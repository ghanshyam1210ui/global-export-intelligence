import * as cheerio from 'cheerio';
import type { BuyerType, Prisma } from '@prisma/client';
import { env, integrationAvailability } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';
import {
  cleanEmail,
  cleanPhone,
  extractDomain,
  normalizeCompanyName,
  normalizeWebsiteUrl,
} from '../utils/normalize.js';
import { safeFetchPublicUrl } from '../utils/safe-fetch.js';
import {
  classifySearchCandidatesBatch,
  evaluateBuyerQualification,
  findPrimaryCountryMismatch,
  hasExplicitImportActivityEvidence,
  hasProcurementAndProductEvidence,
  isDataProviderHost,
  isDirectoryHost,
  isLikelyArticleOrCategoryPage,
  isSocialOrMarketplaceHost,
  isThirdPartyListingHost,
  isKnownSupplierHost,
  isBagProduct,
  type ClassificationFailure,
  type ClassificationInputItem,
  type ClassifiedCandidate,
} from './discovery-classifier.service.js';
import { searchImportYetiUsImporters } from './importyeti.service.js';

export interface DiscoveryQueryInput {
  productName: string;
  productCategory?: string;
  targetCountry: string;
  targetCity?: string;
  cityOnly?: boolean;
  buyerType?: BuyerType;
  industry?: string;
  keywords?: string[];
  maxResults?: number;
  userId?: string;
}

export interface DiscoveredCandidate {
  companyName: string;
  website: string | null;
  country: string;
  city: string | null;
  address: string | null;
  businessCategory: string | null;
  industry: string | null;
  buyerType: BuyerType;
  productsHandled: string[];
  businessEmail: string | null;
  publicPhone: string | null;
  contactPerson: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
  sourceUrl: string;
  sourceProvider: string;
  rawExtractedData?: Record<string, unknown>;
}

export interface ExcludedDiscoveryCandidate {
  title: string;
  companyName: string | null;
  sourceUrl: string;
  officialWebsite: string | null;
  entityType: string;
  buyerSuitability: string;
  confidenceScore: number | null;
  exclusionReason: string;
  evidence: string;
}

export interface QualifiedDiscoveryItem {
  buyer: Awaited<ReturnType<typeof prisma.buyer.create>>;
  classification: ClassifiedCandidate;
  reviewStatus: 'QUALIFIED_BUYER' | 'POTENTIAL_BUYER_REVIEW';
}

interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
  queryIndex?: number;
}

export interface SearchGeoOptions {
  gl?: string;
  location?: string;
}

interface DiscoveryProvider {
  name: string;
  isConfigured(): boolean;
  search(query: string, limit: number, geo?: SearchGeoOptions): Promise<SearchResultItem[]>;
}

class SerperDiscoveryProvider implements DiscoveryProvider {
  name = 'serper';
  isConfigured() {
    return integrationAvailability.serper;
  }
  async search(query: string, limit: number, geo?: SearchGeoOptions): Promise<SearchResultItem[]> {
    const payload: Record<string, unknown> = {
      q: query,
      num: Math.min(limit, 10),
    };
    if (geo?.gl) {
      payload.gl = geo.gl;
    }
    // Serper's Google Search endpoint uses country-level "gl".
    // The "location" field is for Places/Maps endpoints, not /search.
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': env.SERPER_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(env.DISCOVERY_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Serper API error: HTTP ${res.status}`);
    }
    const json = (await res.json()) as { organic?: Array<{ title?: string; link?: string; snippet?: string }> };
    return (json.organic ?? [])
      .filter((item) => item.link && item.title)
      .map((item) => ({
        title: item.title!,
        url: item.link!,
        snippet: item.snippet ?? '',
      }));
  }
}

class SerpApiDiscoveryProvider implements DiscoveryProvider {
  name = 'serpapi';
  isConfigured() {
    return integrationAvailability.serpapi;
  }
  async search(query: string, limit: number, _geo?: SearchGeoOptions): Promise<SearchResultItem[]> {
    const url = new URL('https://serpapi.com/search.json');
    url.searchParams.set('q', query);
    url.searchParams.set('api_key', env.SERPAPI_KEY);
    url.searchParams.set('num', String(Math.min(limit, 20)));
    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(env.DISCOVERY_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`SerpAPI error: HTTP ${res.status}`);
    }
    const json = (await res.json()) as { organic_results?: Array<{ title?: string; link?: string; snippet?: string }> };
    return (json.organic_results ?? [])
      .filter((item) => item.link && item.title)
      .map((item) => ({
        title: item.title!,
        url: item.link!,
        snippet: item.snippet ?? '',
      }));
  }
}

class PublicWebDiscoveryProvider implements DiscoveryProvider {
  name = 'web_discovery';
  isConfigured() {
    return true;
  }
  async search(query: string, limit: number, _geo?: SearchGeoOptions): Promise<SearchResultItem[]> {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await safeFetchPublicUrl(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GlobalExportIntelligence/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(env.DISCOVERY_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Public search HTTP ${res.status}`);
    }
    const html = await readLimitedResponseText(res, env.DISCOVERY_MAX_HTML_BYTES);
    const $ = cheerio.load(html);
    const results: SearchResultItem[] = [];

    $('.result').each((_, el) => {
      if (results.length >= limit) return;
      const anchor = $(el).find('.result__a').first();
      const title = anchor.text().trim();
      let href = anchor.attr('href') ?? '';
      const snippet = $(el).find('.result__snippet').text().trim();

      if (href.includes('uddg=')) {
        try {
          const parsed = new URL(href.startsWith('http') ? href : `https:${href}`);
          const target = parsed.searchParams.get('uddg');
          if (target) href = decodeURIComponent(target);
        } catch {
          // keep original href
        }
      }

      if (title && href.startsWith('http')) {
        results.push({ title, url: href, snippet });
      }
    });

    if (!results.length && !$('.no-results, .result--no-result').length) {
      throw new Error('Public search returned an unreadable page. Please retry later.');
    }
    return results;
  }
}

async function readLimitedResponseText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    return (await res.text()).slice(0, maxBytes);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      const remaining = maxBytes - totalBytes;
      if (remaining <= 0) {
        await reader.cancel().catch(() => {});
        break;
      }

      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf-8');
}

export async function extractCompanyMetadataFromUrl(url: string, timeoutMs = 8000): Promise<{
  contactPages?: string[];
  emailSource?: string;
  phoneSource?: string;
  locationText?: string;
  title: string | null;
  siteName: string | null;
  description: string | null;
  pageTextExcerpt: string | null;
  emails: string[];
  phones: string[];
  linkedinUrl: string | null;
  httpStatus: number | null;
  error?: string;
}> {
  try {
    const res = await safeFetchPublicUrl(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GlobalExportIntelligence/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      return {
        title: null,
        siteName: null,
        description: null,
        pageTextExcerpt: null,
        emails: [],
        phones: [],
        linkedinUrl: null,
        httpStatus: res.status,
      };
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html')) {
      return {
        title: null,
        siteName: null,
        description: null,
        pageTextExcerpt: null,
        emails: [],
        phones: [],
        linkedinUrl: null,
        httpStatus: res.status,
      };
    }

    const html = await readLimitedResponseText(res, env.DISCOVERY_MAX_HTML_BYTES);
    const $ = cheerio.load(html);

    const title = $('title').first().text().trim() || $('meta[property="og:title"]').attr('content')?.trim() || null;
    const siteName = $('meta[property="og:site_name"]').attr('content')?.trim() || null;
    const description =
      $('meta[name="description"]').attr('content')?.trim() ||
      $('meta[property="og:description"]').attr('content')?.trim() ||
      null;

    // Strip scripts/styles before extracting contacts and visible text
    $('script, style, noscript').remove();
    $('p, li, td, br, h1, h2, h3, h4, section, div, address, footer').after('\n');
    const contactPages = new Set<string>();
    const locationText = $('address, footer, [itemprop="address"]').text().replace(/\s+/g, ' ').trim().slice(0, 1200);
    const base = new URL(url);
    $('a[href]').each((_, el) => {
      if (contactPages.size >= 2) return;
      try {
        const page = new URL($(el).attr('href')!, base);
        if (page.origin !== base.origin || page.username || page.password || page.pathname === base.pathname) return;
        if (!/\/(?:contact(?:[-_]?(?:us|info))?|get-in-touch|locations|our-offices|customer-service)(?:\.html?)?\/?$/i.test(page.pathname)) return;
        page.search = '';
        page.hash = '';
        contactPages.add(page.href);
      } catch { /* Skip invalid links. */ }
    });
    const rawBodyText = $('body').text();

    const mailtoEmails = $('a[href^="mailto:"]')
      .map((_, el) => $(el).attr('href')?.replace(/^mailto:/i, '').split('?')[0])
      .get();
    const regexEmails = rawBodyText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];

    const uniqueEmails = Array.from(
      new Set(
        [...mailtoEmails, ...regexEmails]
          .map((e) => cleanEmail(e))
          .filter((e): e is string => Boolean(e))
          .filter((e) => !e.endsWith('.png') && !e.endsWith('.jpg') && !e.includes('example.com')),
      ),
    ).slice(0, 5);

    const telPhones = $('a[href^="tel:"]')
      .map((_, el) => $(el).attr('href')?.replace(/^tel:/i, ''))
      .get();
    const labeledPhones = Array.from(rawBodyText.matchAll(/\b(?:phone|tel(?:ephone)?|call(?: us)?|mobile)\s*[:.]?\s*(\+?\d[\d ().-]{6,23}\d)/gi), match => match[1]);
    const uniquePhones = Array.from(
      new Set([...telPhones, ...labeledPhones].map(p => cleanPhone(p)).filter((p): p is string =>
        Boolean(p && /^\d{7,15}$/.test(p.replace(/\D/g, ''))))),
    ).slice(0, 3);

    const linkedinUrl =
      $('a[href*="linkedin.com/company/"]').first().attr('href') ||
      $('a[href*="linkedin.com/in/"]').first().attr('href') ||
      null;

    // Exclude navigation/header/footer boilerplate for cleaner classification excerpts
    $('nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"]').remove();
    const cleanedMainText = $('body').text().replace(/\s+/g, ' ').trim();
    const fallbackBodyText = rawBodyText.replace(/\s+/g, ' ').trim();
    const pageTextExcerpt =
      (cleanedMainText.length >= 100 ? cleanedMainText : fallbackBodyText).slice(0, 3500) || null;

    return {
      title,
      siteName,
      description,
      pageTextExcerpt,
      contactPages: [...contactPages],
      locationText,
      ...(uniqueEmails.length ? { emailSource: url } : {}),
      ...(uniquePhones.length ? { phoneSource: url } : {}),
      emails: uniqueEmails,
      phones: uniquePhones,
      linkedinUrl,
      httpStatus: res.status,
    };
  } catch (err) {
    return {
      title: null,
      siteName: null,
      description: null,
      pageTextExcerpt: null,
      emails: [],
      phones: [],
      linkedinUrl: null,
      httpStatus: null,
      error: err instanceof Error ? err.message : 'Fetch failed',
    };
  }
}

type WebsiteMetadata = Awaited<ReturnType<typeof extractCompanyMetadataFromUrl>>;

// Follow at most two contact links published on the same origin. Never guess URLs.
export async function extractPublicContacts(url: string, existing?: WebsiteMetadata, needLocation = false): Promise<WebsiteMetadata> {
  const initial = existing ?? await extractCompanyMetadataFromUrl(url);
  if (!initial.contactPages?.length || (!needLocation && initial.emails.length && initial.phones.length)) return initial;
  const pages = await Promise.all(initial.contactPages.map(link => extractCompanyMetadataFromUrl(link, 3200)));
  const all = [initial, ...pages];
  return {
    ...initial,
    emails: [...new Set(all.flatMap(page => page.emails))].slice(0, 5),
    phones: [...new Set(all.flatMap(page => page.phones))].slice(0, 3),
    emailSource: all.find(page => page.emails.length)?.emailSource,
    phoneSource: all.find(page => page.phones.length)?.phoneSource,
    locationText: [initial.locationText, ...pages.flatMap(page => [page.locationText, page.pageTextExcerpt])].filter(Boolean).join(' '),
  };
}

const MAX_DISCOVERY_QUERIES = 6;

const COUNTRY_GL_CODES: Record<string, string> = {
  usa: 'us',
  us: 'us',
  'u.s.': 'us',
  'u.s.a.': 'us',
  'united states': 'us',
  'united states of america': 'us',
  uk: 'gb',
  'u.k.': 'gb',
  gb: 'gb',
  'united kingdom': 'gb',
  'great britain': 'gb',
  canada: 'ca',
  ca: 'ca',
  germany: 'de',
  de: 'de',
  deutschland: 'de',
  france: 'fr',
  fr: 'fr',
  italy: 'it',
  it: 'it',
  spain: 'es',
  es: 'es',
  netherlands: 'nl',
  nl: 'nl',
  australia: 'au',
  au: 'au',
  uae: 'ae',
  ae: 'ae',
  'united arab emirates': 'ae',
  'saudi arabia': 'sa',
  sa: 'sa',
  singapore: 'sg',
  sg: 'sg',
  japan: 'jp',
  jp: 'jp',
  india: 'in',
  in: 'in',
  brazil: 'br',
  br: 'br',
  mexico: 'mx',
  mx: 'mx',
  poland: 'pl',
  pl: 'pl',
  sweden: 'se',
  se: 'se',
  switzerland: 'ch',
  ch: 'ch',
  belgium: 'be',
  be: 'be',
  'south korea': 'kr',
  kr: 'kr',
  indonesia: 'id',
  id: 'id',
  vietnam: 'vn',
  vn: 'vn',
  thailand: 'th',
  th: 'th',
  malaysia: 'my',
  my: 'my',
  turkey: 'tr',
  tr: 'tr',
  'south africa': 'za',
  za: 'za',
  nigeria: 'ng',
  ng: 'ng',
  kenya: 'ke',
  ke: 'ke',
};

const COUNTRY_DISPLAY_NAMES: Record<string, string> = {
  us: 'United States',
  gb: 'United Kingdom',
  ae: 'United Arab Emirates',
};

const US_CITY_LOCATIONS: Record<string, string> = {
  chicago: 'Chicago, Illinois, United States',
  'new york': 'New York, New York, United States',
  'los angeles': 'Los Angeles, California, United States',
  houston: 'Houston, Texas, United States',
  miami: 'Miami, Florida, United States',
  seattle: 'Seattle, Washington, United States',
  dallas: 'Dallas, Texas, United States',
  atlanta: 'Atlanta, Georgia, United States',
  'san francisco': 'San Francisco, California, United States',
  boston: 'Boston, Massachusetts, United States',
};

export function resolveCountryCode(country: string): string | undefined {
  const key = country.trim().toLowerCase().replace(/\s+/g, ' ');
  return COUNTRY_GL_CODES[key];
}

export function buildSerperLocation(targetCountry: string, targetCity?: string): string | undefined {
  const city = targetCity?.trim();
  if (!city) return undefined;

  const gl = resolveCountryCode(targetCountry);
  if (gl === 'us') {
    const mappedUsCity = US_CITY_LOCATIONS[city.toLowerCase()];
    if (mappedUsCity) return mappedUsCity;
  }

  const countryDisplay = (gl && COUNTRY_DISPLAY_NAMES[gl]) || targetCountry.trim();
  return `${city}, ${countryDisplay}`;
}

const ORIGIN_PREFIX_REGEX =
  /^(?:indian|india|chinese|china|vietnamese|vietnam|bangladeshi|bangladesh|turkish|turkey|pakistani|pakistan|indonesian|indonesia|thai|thailand|mexican|mexico|brazilian|brazil|italian|italy|german|germany|korean|south korean|japanese|japan|american|european)\s+/i;

export function stripOriginPrefix(productName: string): string | null {
  const trimmed = productName.trim();
  const stripped = trimmed
    .replace(ORIGIN_PREFIX_REGEX, '')
    .replace(/\s+made in\s+[a-z\s]+$/i, '')
    .trim();
  if (!stripped || stripped.toLowerCase() === trimmed.toLowerCase() || stripped.length < 4) {
    return null;
  }
  return stripped;
}

const BUYER_TYPE_SEARCH_TERMS: Record<BuyerType, string> = {
  IMPORTER: '("importer" OR "importers" OR "importing" OR "imports" OR "imported from")',
  WHOLESALER: '("wholesale buyer" OR "wholesaler" OR "stockist" OR "purchasing")',
  DISTRIBUTOR: '("distributor" OR "distributors" OR "stockist" OR "purchasing" OR "sourcing")',
  RETAILER: '("retail buyer" OR "category buyer" OR "merchandising" OR "purchasing")',
  MANUFACTURER: '("raw material buyer" OR "procurement" OR "sourcing manager" OR "purchasing manager")',
  TRADING_COMPANY: '("trading company" OR "importer" OR "purchasing" OR "sourcing")',
  PROCUREMENT_COMPANY: '("procurement" OR "sourcing manager" OR "purchasing manager" OR "buyer")',
};

const SEARCH_EXCLUSION_DOMAINS = [
  // Keep Google operators deliberately small. Large generated -site lists can
  // make searches overly restrictive and were still returning these pages.
  'alibaba.com',
  'indiamart.com',
  'tradeindia.com',
  'tradewheel.com',
  'exporthub.com',
  'thomasnet.com',
  'volza.com',
  'seair.co.in',
];

const SEARCH_EXCLUSION_TERMS = [
  '-"import data"',
  '-"shipment data"',
  '-"customs data"',
  '-"supplier directory"',
  '-"manufacturer and exporter"',
  '-"factory direct"',
  '-filetype:pdf',
];

function buildExclusionSuffix(): string {
  const siteExclusions = SEARCH_EXCLUSION_DOMAINS.map((domain) => `-site:${domain}`);
  return [...siteExclusions, ...SEARCH_EXCLUSION_TERMS].join(' ');
}

function quotePhrase(value: string): string {
  const cleaned = value.replace(/"/g, '').trim();
  return cleaned.includes(' ') ? `"${cleaned}"` : cleaned;
}

const GENERIC_SEARCH_CONTEXT_WORDS = new Set([
  'and',
  'bulk',
  'wholesale',
  'textile',
  'textiles',
  'retail',
  'bag',
  'bags',
  'supplier',
  'suppliers',
  'manufacturer',
  'manufacturers',
  'exporter',
  'exporters',
  'importer',
  'importers',
  'buyer',
  'buyers',
  'sourcing',
]);

function keepSpecificSearchContext(value: string): boolean {
  const words = value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return words.length > 0 && words.some((word) => !GENERIC_SEARCH_CONTEXT_WORDS.has(word));
}

function buildProductSynonymGroup(baseProduct: string, originalProduct: string): string {
  const normalized = baseProduct.toLowerCase();
  const variants = [quotePhrase(baseProduct)];
  if (isBagProduct(originalProduct)) {
    if (/cotton/.test(normalized)) {
      variants.push('"cotton shopping bags"', '"cotton bags"');
    }
    if (/tote/.test(normalized)) {
      variants.push('"canvas tote bags"', '"reusable cotton bags"');
    }
    if (/canvas/.test(normalized)) {
      variants.push('"cotton tote bags"');
    }
    if (!/cotton|canvas/.test(normalized)) {
      variants.push('"reusable shopping bags"', '"promotional tote bags"');
    }
  }
  return `(${Array.from(new Set(variants)).join(' OR ')})`;
}

export function buildSearchQueries(input: DiscoveryQueryInput): string[] {
  const product = input.productName.trim();
  // Buyers are in the target market; keep origin-country wording out of the lead query.
  const baseProduct = stripOriginPrefix(product) ?? product;
  const buyerType = input.buyerType ?? 'IMPORTER';
  const roleTerms = BUYER_TYPE_SEARCH_TERMS[buyerType] ?? BUYER_TYPE_SEARCH_TERMS.IMPORTER;
  const city = input.targetCity?.trim() ?? '';
  const country = input.targetCountry.trim();
  const exclusions = buildExclusionSuffix();
  const localMarket = [city, country].filter(Boolean);
  const countryMarket = input.cityOnly ? localMarket : [country].filter(Boolean);
  const purchaseIntentTerms = '("buying" OR "purchasing" OR "procurement" OR "sourcing")';
  const decisionMakerTerms =
    '("purchasing manager" OR "sourcing manager" OR "category buyer" OR "procurement manager")';
  const productGroup = buildProductSynonymGroup(baseProduct, product);

  const candidates: string[] = [];

  // 1. Exact product + buyer role in the requested city.
  candidates.push(
    [quotePhrase(baseProduct), roleTerms, purchaseIntentTerms, ...localMarket, exclusions]
      .filter(Boolean)
      .join(' '),
  );

  // 2. Exact product + decision-makers in the requested city.
  candidates.push(
    [quotePhrase(baseProduct), roleTerms, decisionMakerTerms, ...localMarket, exclusions]
      .filter(Boolean)
      .join(' '),
  );

  // 3. Search the whole destination country using natural product synonyms.
  // This is the key fallback when a city-specific search is too restrictive.
  candidates.push(
    [productGroup, roleTerms, purchaseIntentTerms, ...countryMarket, exclusions]
      .filter(Boolean)
      .join(' '),
  );

  // 4. Broaden buyer vocabulary nationally without drifting into ordinary retail catalogues.
  const countryBuyerTerms =
    buyerType === 'IMPORTER'
      ? '("importer" OR "importers" OR "importing" OR "imports" OR "imported from")'
      : '("wholesale buyer" OR "retail buyer" OR "category buyer" OR "procurement manager")';
  candidates.push(
    [productGroup, countryBuyerTerms, buyerType === 'IMPORTER' ? '("we import" OR "direct importer" OR "we source")' : decisionMakerTerms, ...countryMarket, exclusions]
      .filter(Boolean)
      .join(' '),
  );

  // 5. Reach likely purchasing channels (promotional merchandise, corporate
  // gifting and retail packaging) while retaining product + buyer intent.
  if (isBagProduct(product)) {
    candidates.push(
      [
        productGroup,
        '("promotional products" OR "branded merchandise" OR "corporate gifting" OR "retail packaging")',
        buyerType === 'IMPORTER'
          ? '("importer" OR "importers" OR "importing" OR "imports")'
          : '("purchasing" OR "sourcing" OR "procurement" OR "buyer")',
        ...countryMarket,
        exclusions,
      ]
        .filter(Boolean)
        .join(' '),
    );
  }

  // 6. Use genuinely specific user context; do not let generic labels such as
  // "Textile & Retail" replace the actual buying intent.
  const contextTerms = Array.from(
    new Set(
      [input.productCategory, input.industry, ...(input.keywords ?? [])]
        .map((term) => term?.trim() ?? '')
        .filter((term) => term.length >= 4 && keepSpecificSearchContext(term)),
    ),
  );
  if (contextTerms.length > 0) {
    const contextGroup =
      contextTerms.length === 1
        ? quotePhrase(contextTerms[0])
        : `(${contextTerms.map(quotePhrase).join(' OR ')})`;
    candidates.push(
      [productGroup, contextGroup, roleTerms, purchaseIntentTerms, ...countryMarket, exclusions]
        .filter(Boolean)
        .join(' '),
    );
  }

  // A shorter local query reaches company profiles missed by procurement jargon.
  if (city && buyerType === 'IMPORTER' && candidates.length < MAX_DISCOVERY_QUERIES) {
    candidates.push([productGroup, '("we import" OR "we source" OR "direct importer" OR "imported by")',
      quotePhrase(city), country, exclusions].join(' '));
  }
  return Array.from(new Set(candidates)).slice(0, MAX_DISCOVERY_QUERIES);
}

const MAX_DIRECTORY_LISTING_PAGES = 3;
const MAX_DIRECTORY_RFQ_AGE_DAYS = 180;

export interface DirectoryBuyerLead {
  title: string;
  buyerName: string | null;
  companyName: string | null;
  targetCountry: string;
  location: string | null;
  cityMatch: 'MATCHED' | 'NOT_CONFIRMED' | 'NOT_REQUESTED';
  quantity: string | null;
  requirement: string;
  postedAt: string;
  expiresAt: string | null;
  sourceDirectory: string;
  sourceUrl: string;
}

export function isBuyerDirectoryCategoryUrl(url: string): boolean {
  if (!isDirectoryHost(url)) return false;
  try {
    const pathname = new URL(url).pathname;
    return /\/(?:buyers?|importers?)\/[^/?#]+/i.test(pathname);
  } catch {
    return false;
  }
}

/**
 * Extract public RFQ/buy-request records from a B2B category page.
 * They are intentionally returned as unverified RFQ opportunities, not as
 * Buyer rows: directory pages frequently hide the company and contact identity.
 */
export function parseBuyerDirectoryListingHtml(
  html: string,
  directoryUrl: string,
  productName: string,
  targetCountry: string,
  targetCity?: string,
): DirectoryBuyerLead[] {
  const directoryDomain = extractDomain(directoryUrl);
  const targetCountryCode = resolveCountryCode(targetCountry);
  if (!directoryDomain || !targetCountryCode) return [];

  const $ = cheerio.load(html);
  $('script, style, noscript, nav, header, footer, aside').remove();

  $('p, div, li, td, br, h2, h3, h4').after(' ');
  const normalizedProduct = stripOriginPrefix(productName) ?? productName;
  const productTerms = Array.from(
    new Set(
      normalizedProduct
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= 3 && !['and', 'the', 'for', 'with'].includes(word)),
    ),
  );
  if (!productTerms.length) return [];
  const results: DirectoryBuyerLead[] = [];
  const seenUrls = new Set<string>();
  const buyingIntent = /\b(buyer|importer|importing|buy(?:ing)?|purchas(?:e|ing)|procurement|sourcing|quotation|quote|rfq|need|looking for|required quantity)\b/i;

  const parseDate = (raw: string | undefined): string | null => {
    if (!raw) return null;
    const normalized = raw
      .replace(/(\d{1,2}),\s*([A-Za-z])/g, '$1 $2')
      .replace(/,\s*/g, ' ')
      .trim();
    const parsed = new Date(normalized + ' UTC');
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  };

  for (const anchor of $('a[href]').toArray()) {
    const $anchor = $(anchor);
    const title = $anchor.text().replace(/\s+/g, ' ').trim();
    if (title.length < 6 || title.length > 180) continue;

    let detailUrl: URL;
    try {
      detailUrl = new URL($anchor.attr('href') ?? '', directoryUrl);
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(detailUrl.protocol) || extractDomain(detailUrl.href) !== directoryDomain) {
      continue;
    }
    if (detailUrl.pathname === new URL(directoryUrl).pathname || /\/(?:login|signup|contact|inquire)\b/i.test(detailUrl.pathname)) {
      continue;
    }

    const parentTexts = $anchor
      .parents()
      .toArray()
      .map((parent) => $(parent).text().replace(/\s+/g, ' ').trim());
    const cardText =
      parentTexts.find((candidateText) => {
        // Adjacent directory fields can be concatenated without whitespace,
        // for example: "Import To: USPosted Date: 24 Nov 2026".
        const hasDate = /(?:Posted Date|Dated Posted)\s*[:|]?\s*/i.test(candidateText);
        const hasCountry = /(?:Import To|Country(?:\/Region)?)\s*[:|]?\s*/i.test(candidateText);
        return hasDate && hasCountry && candidateText.length <= 5000;
      }) ?? '';
    if (!cardText) continue;
    if (!buyingIntent.test(cardText)) continue;

    const combined = (title + ' ' + cardText).toLowerCase();
    const words = new Set(combined.split(/[^a-z0-9]+/).map(word => word.replace(/s$/, '')));
    const matchingTerms = productTerms.filter(term => words.has(term.replace(/s$/, '')));
    if (matchingTerms.length < Math.min(2, productTerms.length)) continue;

    // A delivery country takes precedence over a buyer's contact address.
    const destination = cardText.match(/\bImport To\s*[:|]?\s*([a-z. ]+?)(?=\s*(?:Posted Date|Dated Posted|Expire Date|Country|Address|Email|Mobile|Name|Buying Products|Required Quantity|$))/i)?.[1];
    const countryLabel = cardText.match(/\bCountry(?:\/Region)?\s*[:|]\s*([a-z. ]+?)(?=\s*(?:Posted Date|Dated Posted|Expire Date|Address|Email|Mobile|Name|Buying Products|Required Quantity|$))/i)?.[1];
    const recordCountryCode = resolveCountryCode(destination ?? countryLabel ?? '');
    if (!recordCountryCode || recordCountryCode !== targetCountryCode) continue;

    const postedRaw = cardText.match(/(?:Posted Date|Dated Posted)\s*[:|]?\s*([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s*,?\s*[A-Za-z]{3,9}\s*,?\s*\d{4})/i)?.[1];
    const postedAt = parseDate(postedRaw);
    if (!postedAt) continue;
    const today = new Date().toISOString().slice(0, 10);
    const ageMs = Date.parse(today) - Date.parse(postedAt);
    if (ageMs > MAX_DIRECTORY_RFQ_AGE_DAYS * 24 * 60 * 60 * 1000 || ageMs < 0) continue;

    const expiresRaw = cardText.match(/Expire Date\s*[:|]?\s*([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s*,?\s*[A-Za-z]{3,9}\s*,?\s*\d{4})/i)?.[1];
    const expiresAt = parseDate(expiresRaw);
    if (/Expire Date/i.test(cardText) && (!expiresAt || expiresAt < today)) continue;

    const address = cardText.match(/\bAddress\s*[:|]?\s*(.+?)(?=\s+(?:Country|Email|Mobile|Import To)\s*[:|]|$)/i)?.[1]?.trim() ?? null;
    const delivery = cardText.match(/\bDelivery to\s+([^.;]+)/i)?.[1]?.trim() ?? null;
    const location = address || delivery;
    const city = targetCity?.trim() ?? '';
    const hasSpecificLocation = Boolean(location && location.includes(',') && !/^(?:USA|United States|US)$/i.test(location));
    const cityMatches = Boolean(city && location && location.toLowerCase().includes(city.toLowerCase()));
    if (city && hasSpecificLocation && !cityMatches) continue;

    const name = cardText.match(/\bName\s*[:|]\s*(.{2,80}?)(?=\s+(?:Address|Country|Email|Mobile|Buying Products)\s*[:|]|$)/i)?.[1]?.trim() ?? null;
    const company = cardText.match(/\bCompany Name\s*[:|]\s*(.{2,100}?)(?=\s+(?:Address|Country|Email|Mobile)\s*[:|]|$)/i)?.[1]?.trim() ?? null;
    const companyName = company && !/^(register to contact|contact buyer|not disclosed)$/i.test(company) ? company : null;
    const quantity = cardText.match(/\bRequired Quantity\s*[:|]?\s*(.{1,100}?)(?=\s+Frequency\s*[:|]?|$)/i)?.[1]?.trim() ?? null;
    const cleanUrl = normalizeWebsiteUrl(detailUrl.href);
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);
    results.push({
      title,
      buyerName: name && !/^(contact buyer|procurement team)$/i.test(name) ? name : null,
      companyName,
      targetCountry,
      location,
      cityMatch: !city ? 'NOT_REQUESTED' : cityMatches ? 'MATCHED' : 'NOT_CONFIRMED',
      quantity: quantity && !/^contact buyer$/i.test(quantity) ? quantity : null,
      requirement: cardText.slice(0, 1200),
      postedAt,
      expiresAt,
      sourceDirectory: directoryDomain,
      sourceUrl: cleanUrl,
    });
  }

  return results;
}

async function expandBuyerDirectoryPage(
  item: SearchResultItem,
  productName: string,
  targetCountry: string,
  targetCity?: string,
): Promise<DirectoryBuyerLead[]> {
  try {
    const response = await safeFetchPublicUrl(item.url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GlobalExportIntelligence/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !(response.headers.get('content-type') ?? '').includes('text/html')) {
      return [];
    }
    const html = await readLimitedResponseText(response, env.DISCOVERY_MAX_HTML_BYTES);
    return parseBuyerDirectoryListingHtml(html, item.url, productName, targetCountry, targetCity);
  } catch (err) {
    logger.info(
      { url: item.url, error: err instanceof Error ? err.message : 'Directory fetch failed' },
      'Skipping inaccessible B2B buyer listing page',
    );
    return [];
  }
}

export async function findDuplicateBuyer(candidate: {
  companyName: string;
  website?: string | null;
  businessEmail?: string | null;
  userId: string;
}) {
  const normalizedName = normalizeCompanyName(candidate.companyName);
  const normalizedDomain = extractDomain(candidate.website);
  const cleanedEmail = cleanEmail(candidate.businessEmail);

  const orConditions: Prisma.BuyerWhereInput[] = [];
  if (normalizedDomain) orConditions.push({ normalizedDomain });
  if (cleanedEmail) orConditions.push({ businessEmail: cleanedEmail });
  if (normalizedName.length >= 3) orConditions.push({ normalizedName });

  if (orConditions.length === 0) return null;

  return prisma.buyer.findFirst({
    where: {
      AND: [
        { OR: orConditions },
        { OR: [{ verificationStatus: 'VERIFIED' }, { crmProfiles: { some: { userId: candidate.userId } } }] },
      ],
    },
    select: { id: true, companyName: true, normalizedDomain: true, businessEmail: true, verificationStatus: true },
  });
}

const DIRECT_COMPANY_ENTITY_TYPES = new Set([
  'IMPORTER',
  'DISTRIBUTOR',
  'WHOLESALER',
  'RETAILER',
  'MANUFACTURER',
]);

export function resolveOfficialWebsite(
  candidate: ClassifiedCandidate,
  sourceUrl: string,
  sourceTitle: string,
  meta: {
    siteName: string | null;
    emails: string[];
    httpStatus: number | null;
  } | null,
): string | null {
  if (candidate.officialWebsite) {
    return candidate.officialWebsite;
  }
  if (!candidate.companyName || isThirdPartyListingHost(sourceUrl) || candidate.isGenericOrArticlePage || isLikelyArticleOrCategoryPage(sourceUrl, sourceTitle)) {
    return null;
  }
  if (!DIRECT_COMPANY_ENTITY_TYPES.has(candidate.entityType)) {
    return null;
  }
  if (!meta || meta.httpStatus === null || meta.httpStatus < 200 || meta.httpStatus >= 400) {
    return null;
  }
  const domain = extractDomain(sourceUrl);
  if (!domain) return null;

  const domainStem = domain.split('.')[0]?.replace(/[^a-z0-9]/g, '') ?? '';
  const companyTokens = normalizeCompanyName(candidate.companyName)
    .split(' ')
    .filter((t) => t.length >= 3);
  const domainMatchesCompany = domainStem.length >= 3 && companyTokens.some((t) => domainStem.includes(t) || t.includes(domainStem));
  const siteNameMatchesCompany =
    Boolean(meta.siteName) && normalizeCompanyName(meta.siteName!) === normalizeCompanyName(candidate.companyName);

  return domainMatchesCompany || siteNameMatchesCompany ? sourceUrl : null;
}

export function hasExplicitCompanyCityEvidence(sourceEvidence: string, targetCity: string): boolean {
  const normalizedCity = targetCity.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!normalizedCity) return false;

  const normalizedEvidence = ` ${sourceEvidence.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const companyLocationPhrases = [
    `headquartered in ${normalizedCity}`,
    `headquarters in ${normalizedCity}`,
    `based in ${normalizedCity}`,
    `located in ${normalizedCity}`,
    `registered in ${normalizedCity}`,
    `incorporated in ${normalizedCity}`,
    `main office in ${normalizedCity}`,
    `office in ${normalizedCity}`,
    `warehouse in ${normalizedCity}`,
    `facility in ${normalizedCity}`,
    `distribution center in ${normalizedCity}`,
    `${normalizedCity} office`,
    `${normalizedCity} headquarters`,
    `${normalizedCity} warehouse`,
    `${normalizedCity} facility`,
  ];

  if (companyLocationPhrases.some((phrase) => normalizedEvidence.includes(` ${phrase} `))) return true;

  const evidenceTokens = normalizedEvidence.trim().split(' ');
  const cityTokens = normalizedCity.split(' ');
  for (let index = 0; index <= evidenceTokens.length - cityTokens.length - 2; index += 1) {
    const cityMatches = cityTokens.every((token, offset) => evidenceTokens[index + offset] === token);
    if (!cityMatches) continue;
    const stateCode = evidenceTokens[index + cityTokens.length];
    const postalCode = evidenceTokens[index + cityTokens.length + 1];
    if (/^[a-z]{2}$/.test(stateCode ?? '') && /^[0-9]{5}$/.test(postalCode ?? '')) {
      return true;
    }
  }
  return false;
}

export async function runBuyerDiscovery(input: DiscoveryQueryInput) {
  if (!input.userId) throw new Error('Discovery requires an authenticated user workspace');
  const startedAt = Date.now();
  const limit = Math.min(input.maxResults ?? env.DISCOVERY_MAX_RESULTS_PER_RUN, 30);
  const queries = buildSearchQueries(input).slice(0, MAX_DISCOVERY_QUERIES);
  const geo: SearchGeoOptions = {
    gl: resolveCountryCode(input.targetCountry),
    location: buildSerperLocation(input.targetCountry, input.targetCity),
  };

  const providers: DiscoveryProvider[] = [
    new SerperDiscoveryProvider(),
    new SerpApiDiscoveryProvider(),
    new PublicWebDiscoveryProvider(),
  ];

  const activeProvider = providers.find((p) => p.isConfigured())!;
  const searchResultBatches: SearchResultItem[][] = [];
  let providerUsed = activeProvider.name;
  let errorMessage: string | null = null;
  let hadSuccessfulQuery = false;
  const queryDiagnostics = queries.map((query) => ({
    query,
    provider: activeProvider.name,
    rawHits: 0,
    uniqueDomains: 0,
    fetchAttempts: 0,
    fetchSuccesses: 0,
    fetchFailures: 0,
    parseSuccesses: 0,
    fetchStatuses: {} as Record<string, number>,
    exclusionReasons: {} as Record<string, number>,
    candidateTypes: {} as Record<string, number>,
    importerEvidenceHits: 0,
    countryMismatches: 0,
    aiFailures: 0,
    duplicateUrls: 0,
    duplicateDomains: 0,
    qualifiedImportersOrBuyers: 0,
    potentialBuyingProspects: 0,
    rfqOpportunities: 0,
    databaseDuplicates: 0,
  }));

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    try {
      const batchResults = await activeProvider.search(q, limit, geo);
      queryDiagnostics[i].rawHits = batchResults.length;
      queryDiagnostics[i].uniqueDomains = new Set(batchResults.map((item) => extractDomain(item.url)).filter(Boolean)).size;
      searchResultBatches.push(batchResults.map((item) => ({ ...item, queryIndex: i })));
      hadSuccessfulQuery = true;
      errorMessage = null;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Discovery search failed';
      queryDiagnostics[i].fetchStatuses.SEARCH_ERROR = (queryDiagnostics[i].fetchStatuses.SEARCH_ERROR ?? 0) + 1;
      logger.warn({ err: errMsg, provider: activeProvider.name, queryIndex: i }, 'Discovery search query failed');
      if (i === 0 && activeProvider.name !== 'web_discovery') {
        try {
          const fallback = new PublicWebDiscoveryProvider();
          const fallbackResults = await fallback.search(q, limit, geo);
          if (!fallbackResults.length) {
            errorMessage = errMsg;
            continue;
          }
          queryDiagnostics[i].provider = fallback.name;
          queryDiagnostics[i].rawHits = fallbackResults.length;
          queryDiagnostics[i].uniqueDomains = new Set(fallbackResults.map((item) => extractDomain(item.url)).filter(Boolean)).size;
          searchResultBatches.push(fallbackResults.map((item) => ({ ...item, queryIndex: i })));
          providerUsed = fallback.name;
          hadSuccessfulQuery = true;
          errorMessage = null;
          break;
        } catch (fallbackErr) {
          errorMessage = fallbackErr instanceof Error ? fallbackErr.message : 'Fallback discovery failed';
        }
      } else if (!hadSuccessfulQuery) {
        errorMessage = errMsg;
      }
    }
  }

  // Interleave result batches so the first city-specific query cannot consume
  // the entire candidate budget before national/synonym searches are considered.
  const rawSearchResults: SearchResultItem[] = [];
  const maxBatchLength = Math.max(0, ...searchResultBatches.map((batch) => batch.length));
  for (let index = 0; index < maxBatchLength; index += 1) {
    for (const batch of searchResultBatches) {
      const item = batch[index];
      if (item) rawSearchResults.push(item);
    }
  }

  // Deduplicate overlapping URLs and domains across queries before extraction & classification
  const seenUrls = new Set<string>();
  const seenDomains = new Set<string>();
  const searchResults: SearchResultItem[] = [];
  for (const item of rawSearchResults) {
    const cleanUrl = normalizeWebsiteUrl(item.url);
    const domain = extractDomain(item.url);
    const queryDiagnostic = queryDiagnostics[item.queryIndex ?? 0];
    if (!cleanUrl || !domain) { queryDiagnostic.fetchStatuses.INVALID_RESULT = (queryDiagnostic.fetchStatuses.INVALID_RESULT ?? 0) + 1; continue; }
    if (seenUrls.has(cleanUrl)) { queryDiagnostic.duplicateUrls++; continue; }
    // A directory can host many different buyer-listing pages; do not collapse
    // every path on that host into a single search result.
    if (!isDirectoryHost(item.url) && seenDomains.has(domain)) { queryDiagnostic.duplicateDomains++; continue; }
    seenUrls.add(cleanUrl);
    if (!isDirectoryHost(item.url)) seenDomains.add(domain);
    searchResults.push(item);
  }

  const expandableDirectoryPages = searchResults
    .filter((item) => isBuyerDirectoryCategoryUrl(item.url))
    .slice(0, MAX_DIRECTORY_LISTING_PAGES);
  const directoryLeadGroups = await Promise.all(
    expandableDirectoryPages.map((item) =>
      expandBuyerDirectoryPage(item, input.productName, input.targetCountry, input.targetCity)
        .then(leads => input.cityOnly ? leads.filter(lead => lead.cityMatch === 'MATCHED') : leads),
    ),
  );
  const rfqUrls = new Set<string>();
  const directoryBuyerLeads = directoryLeadGroups.flatMap((group, index) => group.filter(lead => {
    if (rfqUrls.has(lead.sourceUrl)) return false;
    rfqUrls.add(lead.sourceUrl);
    queryDiagnostics[expandableDirectoryPages[index].queryIndex ?? 0].rfqOpportunities++;
    return true;
  }));
  const directoryLeadsBySource = new Map<string, DirectoryBuyerLead[]>(
    expandableDirectoryPages.map(
      (item, index): [string, DirectoryBuyerLead[]] => [
        normalizeWebsiteUrl(item.url) ?? item.url,
        directoryLeadGroups[index],
      ],
    ),
  );

  // Directory pages are lead sources, not buyer companies. Show matching
  // purchase requests separately and never promote masked identities to Buyer.
  const preExcludedDirectoryCandidates: ExcludedDiscoveryCandidate[] = [];
  for (const item of searchResults) {
    if (!isDirectoryHost(item.url)) continue;
    const reasons = queryDiagnostics[item.queryIndex ?? 0].exclusionReasons;
    reasons.DIRECTORY = (reasons.DIRECTORY ?? 0) + 1;
    const key = normalizeWebsiteUrl(item.url) ?? item.url;
    const leadCount = directoryLeadsBySource.get(key)?.length ?? 0;
    preExcludedDirectoryCandidates.push({
      title: item.title,
      companyName: null,
      sourceUrl: item.url,
      officialWebsite: null,
      entityType: 'DIRECTORY',
      buyerSuitability: 'NOT_A_BUYER',
      confidenceScore: 0,
      exclusionReason: 'Excluded: B2B directory page; matching purchase requests are shown separately as unverified RFQ opportunities.',
      evidence: !directoryLeadsBySource.has(key)
        ? 'Directory listing excluded without a purchase request lookup.'
        : leadCount > 0
        ? leadCount + ' matching purchase request(s) found. Company identity needs verification.'
        : 'No current, product-matched RFQ with a matching destination country was publicly extractable from this page.',
    });
  }

  // Keep RFQs and deterministic exclusions outside the company fetch budget.
  const finalSearchResults: SearchResultItem[] = [];
  const excludedCandidates: ExcludedDiscoveryCandidate[] = [...preExcludedDirectoryCandidates];
  const candidatesToClassify: Array<{
    item: SearchResultItem;
    cleanUrl: string;
    meta: Awaited<ReturnType<typeof extractCompanyMetadataFromUrl>> | null;
    classificationInput: ClassificationInputItem;
  }> = [];

  for (const item of searchResults) {
    if (isDirectoryHost(item.url)) continue;
    const cleanUrl = normalizeWebsiteUrl(item.url);
    const domain = extractDomain(item.url);
    if (!cleanUrl || !domain) continue;

    const queryDiagnostic = queryDiagnostics[item.queryIndex ?? 0];
    if (isBagProduct(input.productName) && isKnownSupplierHost(cleanUrl)) {
      queryDiagnostic.exclusionReasons.KNOWN_SUPPLIER = (queryDiagnostic.exclusionReasons.KNOWN_SUPPLIER ?? 0) + 1;
      excludedCandidates.push({
        title: item.title,
        companyName: item.title,
        sourceUrl: item.url,
        officialWebsite: cleanUrl,
        entityType: 'SUPPLIER',
        buyerSuitability: 'NOT_A_BUYER',
        confidenceScore: 100,
        exclusionReason: 'Excluded: Known product supplier/manufacturer site with no independent evidence of importing or purchasing.',
        evidence: `Domain ${domain} is on the verified product-side supplier exclusion list.`,
      });
      continue;
    }

    if (isSocialOrMarketplaceHost(cleanUrl)) {
      queryDiagnostic.exclusionReasons.SOCIAL_OR_MARKETPLACE = (queryDiagnostic.exclusionReasons.SOCIAL_OR_MARKETPLACE ?? 0) + 1;
      excludedCandidates.push({
        title: item.title,
        companyName: null,
        sourceUrl: item.url,
        officialWebsite: null,
        entityType: 'DIRECTORY',
        buyerSuitability: 'NOT_A_BUYER',
        confidenceScore: 0,
        exclusionReason: 'Excluded: Social media or consumer marketplace domain.',
        evidence: `Domain ${domain} is a social/marketplace platform, not a B2B buyer website.`,
      });
      continue;
    }

    if (isDataProviderHost(cleanUrl)) {
      const reasons = queryDiagnostic.exclusionReasons;
      reasons.DATA_PROVIDER = (reasons.DATA_PROVIDER ?? 0) + 1;
      excludedCandidates.push({
        title: item.title, companyName: null, sourceUrl: item.url, officialWebsite: null,
        entityType: 'DATA_PROVIDER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: null,
        exclusionReason: 'Excluded: Import/trade data provider.',
        evidence: 'The source lists trade data about other companies.',
      });
      continue;
    }
    finalSearchResults.push(item);
  }

  // Preserve interleaved order for ties. Prioritize direct evidence over generic pages.
  if (finalSearchResults.length > limit) {
    const rank = (item: SearchResultItem) => {
      const text = [item.title, item.snippet].join(' ');
      if (isLikelyArticleOrCategoryPage(item.url, item.title) || findPrimaryCountryMismatch(text, input.targetCountry)) return -1;
      if (hasExplicitImportActivityEvidence(text, input.productName, input.targetCountry)) return 2;
      return hasProcurementAndProductEvidence(text, input.productName, input.targetCountry) ? 1 : 0;
    };
    const ranks = new Map(finalSearchResults.map(item => [item, rank(item)]));
    finalSearchResults.sort((a, b) => ranks.get(b)! - ranks.get(a)!);
    finalSearchResults.length = limit;
  }

  // Fetch up to four sites at a time, then assemble AI inputs in stable source order.
  const metadata = new Map<string, Awaited<ReturnType<typeof extractCompanyMetadataFromUrl>>>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, finalSearchResults.length) }, async () => {
    while (next < finalSearchResults.length) {
      const item = finalSearchResults[next++];
      const url = normalizeWebsiteUrl(item.url)!;
      metadata.set(url, await extractCompanyMetadataFromUrl(url));
    }
  }));
  for (const item of finalSearchResults) {
    const cleanUrl = normalizeWebsiteUrl(item.url)!;
    const queryDiagnostic = queryDiagnostics[item.queryIndex ?? 0];
    const meta = metadata.get(cleanUrl)!;
    queryDiagnostic.fetchAttempts++;
    const status = meta?.httpStatus === null || meta?.httpStatus === undefined ? (meta?.error ? 'ERROR' : 'NO_RESPONSE') : String(meta.httpStatus);
    queryDiagnostic.fetchStatuses[status] = (queryDiagnostic.fetchStatuses[status] ?? 0) + 1;
    if (meta?.httpStatus !== null && meta?.httpStatus !== undefined && meta.httpStatus >= 200 && meta.httpStatus < 300) {
      queryDiagnostic.fetchSuccesses++;
      if (meta.pageTextExcerpt && meta.pageTextExcerpt.length >= 100) queryDiagnostic.parseSuccesses++;
    } else queryDiagnostic.fetchFailures++;

    const index = candidatesToClassify.length;
    candidatesToClassify.push({
      item,
      cleanUrl,
      meta,
      classificationInput: {
        index,
        title: item.title,
        sourceUrl: item.url,
        snippet: item.snippet,
        pageTitle: meta?.title ?? null,
        pageDescription: meta?.description ?? null,
        pageTextExcerpt: meta?.pageTextExcerpt ?? null,
        siteName: meta?.siteName ?? null,
        isKnownDirectoryHost: false,
        isKnownDataProviderHost: false,
      },
    });
  }

  const { classified, failures: classificationFailures } = await classifySearchCandidatesBatch(
    candidatesToClassify.map((c) => c.classificationInput),
    {
      productName: input.productName,
      productCategory: input.productCategory,
      targetCountry: input.targetCountry,
      targetCity: input.targetCity,
      buyerType: input.buyerType,
      industry: input.industry,
    },
  );

  const savedBuyers = [];
  const qualifiedBuyers: QualifiedDiscoveryItem[] = [];
  const potentialBuyers: QualifiedDiscoveryItem[] = [];
  const resultBuyerIds: string[] = [];
  let duplicatesCount = 0;

  let remainingContactLookups = 4;
  for (const entry of candidatesToClassify) {
    const idx = entry.classificationInput.index;
    const classifiedCandidate = classified.get(idx);
    if (!classifiedCandidate) {
      // Failed classification — already recorded in classificationFailures; never promote to Buyer
      continue;
    }

    // Deterministic guard against generic article/category URLs
    if (!classifiedCandidate.isGenericOrArticlePage && isLikelyArticleOrCategoryPage(entry.item.url, entry.item.title)) {
      classifiedCandidate.isGenericOrArticlePage = true;
    }

    const sourceEvidence = [
      entry.item.title,
      entry.item.snippet,
      entry.meta?.title,
      entry.meta?.description,
      entry.meta?.pageTextExcerpt,
    ].filter(Boolean).join(' ');
    const evidenceCapturedAt = new Date().toISOString();

    const queryDiagnostic = queryDiagnostics[entry.item.queryIndex ?? 0];
    if (hasExplicitImportActivityEvidence(sourceEvidence, input.productName, input.targetCountry)) queryDiagnostic.importerEvidenceHits++;
    if (findPrimaryCountryMismatch(sourceEvidence, input.targetCountry)) queryDiagnostic.countryMismatches++;
    queryDiagnostic.candidateTypes[classifiedCandidate.entityType] = (queryDiagnostic.candidateTypes[classifiedCandidate.entityType] ?? 0) + 1;
    const decision = evaluateBuyerQualification(
      classifiedCandidate,
      env.DISCOVERY_MIN_CONFIDENCE_SCORE,
      input.buyerType ?? 'IMPORTER',
      input.productName,
      sourceEvidence,
      input.targetCountry,
      input.targetCity,
    );
    if (!decision.qualified || !classifiedCandidate.companyName) {
      const exclusionKey = decision.exclusionReason ?? 'Excluded by buyer qualification rules';
      queryDiagnostic.exclusionReasons[exclusionKey] = (queryDiagnostic.exclusionReasons[exclusionKey] ?? 0) + 1;
      excludedCandidates.push({
        title: entry.item.title,
        companyName: classifiedCandidate.companyName,
        sourceUrl: entry.item.url,
        officialWebsite: classifiedCandidate.officialWebsite,
        entityType: classifiedCandidate.entityType,
        buyerSuitability: classifiedCandidate.buyerSuitability,
        confidenceScore: classifiedCandidate.confidenceScore,
        exclusionReason: decision.exclusionReason ?? 'Excluded by buyer qualification rules.',
        evidence: classifiedCandidate.evidence,
      });
      continue;
    }

    // Determine official website: only fall back when independent domain-to-company evidence exists
    const officialWebsite = resolveOfficialWebsite(
      classifiedCandidate,
      entry.cleanUrl,
      entry.item.title,
      entry.meta,
    );
    const officialDomain = extractDomain(officialWebsite);

    // Extract contact metadata only from the official company website (never from a directory/listing)
    let officialMeta = entry.meta;
    if (officialWebsite && officialWebsite !== entry.cleanUrl) {
      officialMeta = await extractCompanyMetadataFromUrl(officialWebsite);
    } else if (!officialWebsite) {
      officialMeta = null;
    }

    if (officialMeta && officialWebsite && officialMeta.contactPages?.length && remainingContactLookups > 0) {
      remainingContactLookups--;
      officialMeta = await extractPublicContacts(officialWebsite, officialMeta, Boolean(input.targetCity));
    }

    const companyName = classifiedCandidate.companyName.trim().slice(0, 140);
    const businessEmail = officialMeta?.emails[0] ?? null;
    const publicPhone = officialMeta?.phones[0] ?? null;

    const locationEvidence = [sourceEvidence, officialMeta?.locationText, officialMeta?.pageTextExcerpt].filter(Boolean).join(' ');
    const evidencedCompanyCity = input.targetCity && hasExplicitCompanyCityEvidence(locationEvidence, input.targetCity)
      ? input.targetCity.trim() : null;
    if (input.cityOnly && !evidencedCompanyCity) {
      const reason = 'Company location in ' + input.targetCity + ' could not be confirmed.';
      queryDiagnostic.exclusionReasons[reason] = (queryDiagnostic.exclusionReasons[reason] ?? 0) + 1;
      excludedCandidates.push({
        title: entry.item.title, companyName, sourceUrl: entry.item.url, officialWebsite,
        entityType: classifiedCandidate.entityType, buyerSuitability: classifiedCandidate.buyerSuitability,
        confidenceScore: classifiedCandidate.confidenceScore, exclusionReason: reason,
        evidence: 'This search requires explicit local office, warehouse or address evidence.',
      });
      continue;
    }

    const dup = await findDuplicateBuyer({
      companyName,
      website: officialWebsite,
      businessEmail,
      userId: input.userId,
    });

    if (dup) {
      queryDiagnostic.exclusionReasons.DATABASE_DUPLICATE = (queryDiagnostic.exclusionReasons.DATABASE_DUPLICATE ?? 0) + 1;
      queryDiagnostic.databaseDuplicates++;
      duplicatesCount++;
      await prisma.buyerCRM.upsert({
        where: { userId_buyerId: { userId: input.userId, buyerId: dup.id } },
        update: {},
        create: { userId: input.userId, buyerId: dup.id },
      });
      resultBuyerIds.push(dup.id);
      continue;
    }

    const buyer = await prisma.buyer.create({
      data: {
        companyName,
        normalizedName: normalizeCompanyName(companyName),
        website: officialWebsite,
        normalizedDomain: officialDomain,
        country: input.targetCountry.trim(),
        city: evidencedCompanyCity,
        businessCategory: input.productCategory?.trim() || null,
        industry: input.industry?.trim() || null,
        buyerType: decision.mappedBuyerType,
        productsHandled: [input.productName.trim()],
        businessEmail,
        publicPhone,
        linkedinUrl: officialMeta?.linkedinUrl ?? null,
        sourceUrl: entry.item.url,
        sourceProvider: providerUsed,
        verificationStatus: 'PENDING',
        rawExtractedData: {
          snippet: entry.item.snippet,
          pageDescription: officialMeta?.description ?? null,
          allEmails: officialMeta?.emails ?? [],
          allPhones: officialMeta?.phones ?? [],
          emailSource: officialMeta?.emailSource ?? null,
          phoneSource: officialMeta?.phoneSource ?? null,
          httpStatus: officialMeta?.httpStatus ?? null,
          evidenceProvenance: {
            sourceUrl: entry.item.url,
            sourceProvider: providerUsed,
            capturedAt: evidenceCapturedAt,
            sourceExcerpt: sourceEvidence.slice(0, 2400),
            importActivityEvidence: hasExplicitImportActivityEvidence(sourceEvidence, input.productName, input.targetCountry),
            potentialProcurementEvidence: hasProcurementAndProductEvidence(sourceEvidence, input.productName, input.targetCountry),
            requestedCountry: input.targetCountry,
            requestedCity: input.targetCity ?? null,
            cityMatchRationale: !input.targetCity
              ? 'No city-specific filter was requested.'
              : evidencedCompanyCity
                ? `Retrieved source text explicitly identifies the company location in ${evidencedCompanyCity}.`
                : `The requested city (${input.targetCity}) was used for search, but retrieved company-source evidence did not establish a company address or office there; company city was left unset.`,
            countryMatchRationale: findPrimaryCountryMismatch(sourceEvidence, input.targetCountry)
              ? `Excluded because source identifies primary location in ${findPrimaryCountryMismatch(sourceEvidence, input.targetCountry)}.`
              : 'No explicit conflicting primary-country evidence was found. The result passed a same-source-sentence product and target-country evidence check.',
          },
          classification: {
            entityType: classifiedCandidate.entityType,
            buyerSuitability: classifiedCandidate.buyerSuitability,
            confidenceScore: classifiedCandidate.confidenceScore,
            evidence: classifiedCandidate.evidence,
            publicInfo: classifiedCandidate.publicInfo,
            missingInfo: classifiedCandidate.missingInfo,
            reviewStatus: decision.statusCategory,
            confidenceThreshold: env.DISCOVERY_MIN_CONFIDENCE_SCORE,
          },
        },
      },
    });

    await prisma.buyerCRM.create({ data: { buyerId: buyer.id, userId: input.userId } });

    await prisma.buyerActivity.create({
      data: {
        buyerId: buyer.id,
        userId: input.userId,
        action: 'BUYER_DISCOVERED',
        description: `Discovered via ${providerUsed} (${classifiedCandidate.entityType}, ${classifiedCandidate.buyerSuitability}, confidence ${classifiedCandidate.confidenceScore}/100) for "${input.productName}" in ${input.targetCountry}`,
      },
    });

    savedBuyers.push(buyer);
    resultBuyerIds.push(buyer.id);

    const itemPayload: QualifiedDiscoveryItem = {
      buyer,
      classification: classifiedCandidate,
      reviewStatus: decision.statusCategory === 'POTENTIAL_BUYER_REVIEW' ? 'POTENTIAL_BUYER_REVIEW' : 'QUALIFIED_BUYER',
    };
    if (itemPayload.reviewStatus === 'POTENTIAL_BUYER_REVIEW') {
      potentialBuyers.push(itemPayload);
      queryDiagnostic.potentialBuyingProspects++;
    } else {
      qualifiedBuyers.push(itemPayload);
      queryDiagnostic.qualifiedImportersOrBuyers++;
    }
  }

  const isUnitedStatesTarget = geo.gl === 'us';
  const isImporterSearch = (input.buyerType ?? 'IMPORTER') === 'IMPORTER';
  const licensedShipmentProviderDiagnostics = {
    provider: 'importyeti_api',
    enabled: integrationAvailability.importyeti,
    requested: isUnitedStatesTarget && isImporterSearch,
    queried: false,
    rawRows: 0,
    accepted: 0,
    rejectedMissingIdentity: 0,
    rejectedNoShipmentEvidence: 0,
    rejectedCountry: 0,
    rejectedCity: 0,
    requestCost: 0,
    creditsRemaining: null as number | null,
    totalCompanies: 0,
    errorCode: null as string | null,
    error: null as string | null,
  };

  // One bounded ImportYeti request is allowed only for an explicitly enabled U.S. importer search.
  if (licensedShipmentProviderDiagnostics.requested && env.IMPORTYETI_ENABLED) {
    const providerResult = await searchImportYetiUsImporters({
      enabled: env.IMPORTYETI_ENABLED,
      apiKey: env.IMPORTYETI_API_KEY,
      productName: input.productName,
      targetCity: input.targetCity,
      timeoutMs: env.DISCOVERY_REQUEST_TIMEOUT_MS,
    });
    licensedShipmentProviderDiagnostics.queried = providerResult.queried;
    licensedShipmentProviderDiagnostics.rawRows = providerResult.rawRows;
    licensedShipmentProviderDiagnostics.accepted = providerResult.candidates.length;
    licensedShipmentProviderDiagnostics.rejectedMissingIdentity = providerResult.rejectedMissingIdentity;
    licensedShipmentProviderDiagnostics.rejectedNoShipmentEvidence = providerResult.rejectedNoShipmentEvidence;
    licensedShipmentProviderDiagnostics.rejectedCountry = providerResult.rejectedCountry;
    licensedShipmentProviderDiagnostics.rejectedCity = providerResult.rejectedCity;
    licensedShipmentProviderDiagnostics.requestCost = providerResult.requestCost;
    licensedShipmentProviderDiagnostics.creditsRemaining = providerResult.creditsRemaining;
    licensedShipmentProviderDiagnostics.totalCompanies = providerResult.totalCompanies;
    licensedShipmentProviderDiagnostics.errorCode = providerResult.errorCode;
    licensedShipmentProviderDiagnostics.error = providerResult.error;

    if (providerResult.errorCode) {
      logger.warn({ provider: 'importyeti_api', errorCode: providerResult.errorCode }, 'Licensed shipment data provider did not return candidates');
    }

    for (const shipmentCandidate of providerResult.candidates) {
      const capturedAt = new Date().toISOString();
      const shipmentDescription = shipmentCandidate.productDescriptions.join('; ');
      const sourceEvidence = [
        'ImportYeti U.S. import shipment dataset returned ' + shipmentCandidate.matchingShipmentDocuments + ' matching shipment documents.',
        'Product description: ' + shipmentDescription,
        'Company address: ' + shipmentCandidate.companyAddress,
        'Company country code: US',
      ].filter(Boolean).join(' ');
      const classifiedCandidate: ClassifiedCandidate = {
        companyName: shipmentCandidate.companyName,
        officialWebsite: null,
        entityType: 'IMPORTER',
        buyerSuitability: 'BUYER',
        confidenceScore: null,
        evidence: 'ImportYeti reports ' + shipmentCandidate.matchingShipmentDocuments + ' U.S. import shipment documents matching the product filter. Product description: ' + shipmentDescription + '. This shipment-provider evidence still requires independent company verification.',
        publicInfo: [
          'Matching shipment documents: ' + shipmentCandidate.matchingShipmentDocuments,
          ...(shipmentDescription ? ['Provider product descriptions: ' + shipmentDescription] : []),
          ...(shipmentCandidate.companyAddress ? ['Provider company address: ' + shipmentCandidate.companyAddress] : []),
        ],
        missingInfo: [
          'Independent verification of the company identity and current operating status',
          'Official website and direct contact details were not independently established',
        ],
        sourceUrl: shipmentCandidate.companyProfileUrl,
        isGenericOrArticlePage: false,
      };
      const decision = evaluateBuyerQualification(
        classifiedCandidate,
        env.DISCOVERY_MIN_CONFIDENCE_SCORE,
        'IMPORTER',
        input.productName,
        sourceEvidence,
        'United States',
        input.targetCity,
        'IMPORTYETI_US_IMPORT_BOL_PRODUCT_MATCH',
      );
      if (!decision.qualified) {
        excludedCandidates.push({
          title: shipmentCandidate.companyName,
          companyName: shipmentCandidate.companyName,
          sourceUrl: shipmentCandidate.companyProfileUrl,
          officialWebsite: null,
          entityType: classifiedCandidate.entityType,
          buyerSuitability: classifiedCandidate.buyerSuitability,
          confidenceScore: 0,
          exclusionReason: decision.exclusionReason ?? 'Excluded by deterministic shipment-evidence checks.',
          evidence: sourceEvidence.slice(0, 1600),
        });
        continue;
      }

      const duplicate = await findDuplicateBuyer({
        companyName: shipmentCandidate.companyName,
        website: null,
        businessEmail: null,
        userId: input.userId,
      });
      if (duplicate) {
        duplicatesCount++;
        await prisma.buyerCRM.upsert({
          where: { userId_buyerId: { userId: input.userId, buyerId: duplicate.id } },
          update: {},
          create: { userId: input.userId, buyerId: duplicate.id },
        });
        resultBuyerIds.push(duplicate.id);
        continue;
      }

      const buyer = await prisma.buyer.create({
        data: {
          companyName: shipmentCandidate.companyName,
          normalizedName: normalizeCompanyName(shipmentCandidate.companyName),
          website: null,
          normalizedDomain: null,
          country: 'United States',
          city: input.targetCity?.trim() || null,
          address: shipmentCandidate.companyAddress || null,
          businessCategory: input.productCategory?.trim() || null,
          industry: input.industry?.trim() || null,
          buyerType: 'IMPORTER',
          productsHandled: shipmentCandidate.productDescriptions,
          businessEmail: null,
          publicPhone: null,
          linkedinUrl: null,
          sourceUrl: shipmentCandidate.companyProfileUrl,
          sourceProvider: 'importyeti_api',
          verificationStatus: 'PENDING',
          rawExtractedData: {
            evidenceProvenance: {
              sourceUrl: shipmentCandidate.companyProfileUrl,
              sourceProvider: 'importyeti_api',
              capturedAt,
              sourceExcerpt: sourceEvidence.slice(0, 2400),
              importActivityEvidence: true,
              potentialProcurementEvidence: false,
              requestedCountry: input.targetCountry,
              requestedCity: input.targetCity ?? null,
              countryMatchRationale: 'The licensed U.S. import dataset returned company_country_code=US.',
              cityMatchRationale: input.targetCity ? 'A returned company address explicitly matched ' + input.targetCity + '.' : 'No city-specific filter was requested.',
              matchingShipmentDocuments: shipmentCandidate.matchingShipmentDocuments,
              totalShipmentsOnRecord: shipmentCandidate.totalShipmentsOnRecord,
              productDescriptions: shipmentCandidate.productDescriptions,
              productFilter: shipmentCandidate.productFilter,
              providerRequestCost: providerResult.requestCost,
              providerCreditsRemaining: providerResult.creditsRemaining,
              providerCompanyWebsiteCandidates: shipmentCandidate.companyWebsiteCandidates,
            },
            classification: {
              source: 'licensed_shipment_provider',
              confidenceScore: null,
              entityType: 'IMPORTER',
              buyerSuitability: 'BUYER',
              evidence: classifiedCandidate.evidence,
              missingInfo: classifiedCandidate.missingInfo,
            },
          },
        },
      });
      await prisma.buyerCRM.create({ data: { userId: input.userId, buyerId: buyer.id } });
      await prisma.buyerActivity.create({
        data: {
          userId: input.userId,
          buyerId: buyer.id,
          action: 'DISCOVERY',
          description: 'Added from licensed U.S. import shipment evidence (' + shipmentCandidate.matchingShipmentDocuments + ' matching shipment documents).',
        },
      });
      resultBuyerIds.push(buyer.id);
      savedBuyers.push(buyer);
      qualifiedBuyers.push({ buyer, classification: classifiedCandidate, reviewStatus: 'QUALIFIED_BUYER' });
    }
  }
  for (const failure of classificationFailures) {
    const matched = candidatesToClassify.find((entry) => entry.item.url === failure.sourceUrl);
    if (matched) queryDiagnostics[matched.item.queryIndex ?? 0].aiFailures++;
  }
  const discoveryDiagnostics = {
    provider: providerUsed,
    licensedShipmentProvider: licensedShipmentProviderDiagnostics,
    queries: queryDiagnostics,
    rawHits: queryDiagnostics.reduce((sum, item) => sum + item.rawHits, 0),
    uniqueSearchUrls: searchResults.length,
    uniqueCompanyDomains: new Set(finalSearchResults.map((item) => extractDomain(item.url)).filter(Boolean)).size,
    fetchedPages: queryDiagnostics.reduce((sum, item) => sum + item.fetchAttempts, 0),
    fetchSuccesses: queryDiagnostics.reduce((sum, item) => sum + item.fetchSuccesses, 0),
    fetchFailures: queryDiagnostics.reduce((sum, item) => sum + item.fetchFailures, 0),
    parseSuccesses: queryDiagnostics.reduce((sum, item) => sum + item.parseSuccesses, 0),
    importerEvidenceHits: queryDiagnostics.reduce((sum, item) => sum + item.importerEvidenceHits, 0) + licensedShipmentProviderDiagnostics.accepted,
    countryMismatches: queryDiagnostics.reduce((sum, item) => sum + item.countryMismatches, 0),
    classificationFailures: classificationFailures.length,
    duplicateSearchUrls: queryDiagnostics.reduce((sum, item) => sum + item.duplicateUrls, 0),
    duplicateDomains: queryDiagnostics.reduce((sum, item) => sum + item.duplicateDomains, 0),
    databaseDuplicates: queryDiagnostics.reduce((sum, item) => sum + item.databaseDuplicates, 0),
    final: { qualified: qualifiedBuyers.length, potential: potentialBuyers.length, rfqs: directoryBuyerLeads.length, excluded: excludedCandidates.length },
  };
  const finalStatus =
    (errorMessage && savedBuyers.length === 0) ||
    (candidatesToClassify.length > 0 && classificationFailures.length === candidatesToClassify.length && savedBuyers.length === 0)
      ? 'FAILED'
      : 'COMPLETED';

  const searchRecord = await prisma.discoverySearch.create({
    data: {
      userId: input.userId,
      productName: input.productName,
      productCategory: input.productCategory ?? null,
      targetCountry: input.targetCountry,
      targetCity: input.targetCity ?? null,
      buyerType: input.buyerType ?? null,
      industry: input.industry ?? null,
      keywords: input.keywords ?? [],
      provider: providerUsed,
      status: finalStatus,
      resultsCount: savedBuyers.length,
      duplicatesCount,
      diagnostics: discoveryDiagnostics,
      errorMessage:
        errorMessage ??
        (classificationFailures.length > 0 && savedBuyers.length === 0
          ? classificationFailures[0].error
          : null),
      durationMs: Date.now() - startedAt,
    },
  });

  if (resultBuyerIds.length > 0) {
    await prisma.discoveryResult.createMany({
      data: resultBuyerIds.map((buyerId) => ({ searchId: searchRecord.id, buyerId })),
      skipDuplicates: true,
    });
  }

  if (savedBuyers.length > 0) {
    await prisma.notification.create({
      data: {
        userId: input.userId,
        type: 'BUYERS_DISCOVERED',
        title: `${savedBuyers.length} discovery records saved`,
        message: `${qualifiedBuyers.length} qualified and ${potentialBuyers.length} awaiting review for ${input.productName} in ${input.targetCountry} (${duplicatesCount} duplicates skipped, ${excludedCandidates.length} excluded).`,
        link: '/buyers',
      },
    });
  }


  logger.info(
    {
      provider: providerUsed,
      queryCount: queries.length,
      discoveryDiagnostics,
      organicResultCount: rawSearchResults.length,
      uniqueResultCount: searchResults.length,
      companyPageCount: finalSearchResults.length,
      directoryPageCount: preExcludedDirectoryCandidates.length,
      rfqOpportunityCount: directoryBuyerLeads.length,
      classifiedCount: classified.size,
      classificationFailureCount: classificationFailures.length,
      qualifiedCount: qualifiedBuyers.length,
      potentialBuyerCount: potentialBuyers.length,
      excludedCount: excludedCandidates.length,
    },
    'Buyer discovery search pipeline completed',
  );

  return {
    search: searchRecord,
    buyers: savedBuyers,
    qualifiedBuyers,
    potentialBuyers,
    excludedCandidates,
    directoryBuyerLeads,
    classificationFailures,
    duplicatesCount,
    diagnostics: discoveryDiagnostics,
    counts: {
      rawSearchResults: searchResults.length + directoryBuyerLeads.length + licensedShipmentProviderDiagnostics.rawRows,
      qualifiedNewBuyers: qualifiedBuyers.length,
      potentialBuyersNeedingReview: potentialBuyers.length,
      totalSavedBuyers: savedBuyers.length,
      excludedCount: excludedCandidates.length,
      duplicatesCount,
      classificationFailuresCount: classificationFailures.length,
    },
    providerUsed,
    errorMessage: searchRecord.errorMessage,
  };
}
