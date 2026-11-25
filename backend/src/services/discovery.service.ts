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

export interface DiscoveryQueryInput {
  productName: string;
  productCategory?: string;
  targetCountry: string;
  targetCity?: string;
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

interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

interface DiscoveryProvider {
  name: string;
  isConfigured(): boolean;
  search(query: string, limit: number): Promise<SearchResultItem[]>;
}

const EXCLUDED_DOMAINS = new Set([
  'facebook.com',
  'instagram.com',
  'twitter.com',
  'x.com',
  'youtube.com',
  'wikipedia.org',
  'reddit.com',
  'pinterest.com',
  'amazon.com',
  'alibaba.com',
  'indiamart.com',
  'tradeindia.com',
]);

class SerperDiscoveryProvider implements DiscoveryProvider {
  name = 'serper';
  isConfigured() {
    return integrationAvailability.serper;
  }
  async search(query: string, limit: number): Promise<SearchResultItem[]> {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': env.SERPER_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ q: query, num: Math.min(limit, 20) }),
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
  async search(query: string, limit: number): Promise<SearchResultItem[]> {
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
  async search(query: string, limit: number): Promise<SearchResultItem[]> {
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
    const html = await res.text();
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

    return results;
  }
}

export async function extractCompanyMetadataFromUrl(url: string): Promise<{
  title: string | null;
  description: string | null;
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
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return { title: null, description: null, emails: [], phones: [], linkedinUrl: null, httpStatus: res.status };
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html')) {
      return { title: null, description: null, emails: [], phones: [], linkedinUrl: null, httpStatus: res.status };
    }

    const html = (await res.text()).slice(0, 250_000);
    const $ = cheerio.load(html);

    const title = $('title').first().text().trim() || $('meta[property="og:title"]').attr('content')?.trim() || null;
    const description =
      $('meta[name="description"]').attr('content')?.trim() ||
      $('meta[property="og:description"]').attr('content')?.trim() ||
      null;

    const text = $('body').text();
    const mailtoEmails = $('a[href^="mailto:"]')
      .map((_, el) => $(el).attr('href')?.replace(/^mailto:/i, '').split('?')[0])
      .get();
    const regexEmails = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];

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
    const uniquePhones = Array.from(
      new Set(telPhones.map((p) => cleanPhone(p)).filter((p): p is string => Boolean(p))),
    ).slice(0, 3);

    const linkedinUrl =
      $('a[href*="linkedin.com/company/"]').first().attr('href') ||
      $('a[href*="linkedin.com/in/"]').first().attr('href') ||
      null;

    return {
      title,
      description,
      emails: uniqueEmails,
      phones: uniquePhones,
      linkedinUrl,
      httpStatus: res.status,
    };
  } catch (err) {
    return {
      title: null,
      description: null,
      emails: [],
      phones: [],
      linkedinUrl: null,
      httpStatus: null,
      error: err instanceof Error ? err.message : 'Fetch failed',
    };
  }
}

function buildSearchQuery(input: DiscoveryQueryInput): string {
  const buyerLabel = (input.buyerType ?? 'IMPORTER').toLowerCase().replace('_', ' ');
  const parts = [
    input.productName,
    buyerLabel,
    input.targetCity ?? '',
    input.targetCountry,
    input.industry ?? '',
    ...(input.keywords ?? []),
  ]
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.join(' ');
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

export async function runBuyerDiscovery(input: DiscoveryQueryInput) {
  if (!input.userId) throw new Error('Discovery requires an authenticated user workspace');
  const startedAt = Date.now();
  const limit = Math.min(input.maxResults ?? env.DISCOVERY_MAX_RESULTS_PER_RUN, 30);
  const query = buildSearchQuery(input);

  const providers: DiscoveryProvider[] = [
    new SerperDiscoveryProvider(),
    new SerpApiDiscoveryProvider(),
    new PublicWebDiscoveryProvider(),
  ];

  const activeProvider = providers.find((p) => p.isConfigured())!;
  let searchResults: SearchResultItem[] = [];
  let providerUsed = activeProvider.name;
  let errorMessage: string | null = null;

  try {
    searchResults = await activeProvider.search(query, limit);
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'Discovery search failed';
    logger.warn({ err: errorMessage, provider: activeProvider.name }, 'Primary discovery provider failed');
    if (activeProvider.name !== 'web_discovery') {
      try {
        const fallback = new PublicWebDiscoveryProvider();
        searchResults = await fallback.search(query, limit);
        providerUsed = fallback.name;
        errorMessage = null;
      } catch (fallbackErr) {
        errorMessage = fallbackErr instanceof Error ? fallbackErr.message : 'Fallback discovery failed';
      }
    }
  }

  const filtered = searchResults.filter((item) => {
    const domain = extractDomain(item.url);
    return domain && !EXCLUDED_DOMAINS.has(domain);
  });

  const savedBuyers = [];
  const resultBuyerIds: string[] = [];
  let duplicatesCount = 0;

  for (const item of filtered) {
    const domain = extractDomain(item.url);
    const cleanUrl = normalizeWebsiteUrl(item.url);
    const meta = cleanUrl ? await extractCompanyMetadataFromUrl(cleanUrl) : null;

    const rawTitle = meta?.title || item.title;
    const companyName = rawTitle.split(/[\|\-–—:]/)[0].trim().slice(0, 140) || domain || 'Unknown Company';
    const businessEmail = meta?.emails[0] ?? null;
    const publicPhone = meta?.phones[0] ?? null;

    const dup = await findDuplicateBuyer({
      companyName,
      website: cleanUrl,
      businessEmail,
      userId: input.userId,
    });

    if (dup) {
      duplicatesCount++;
      await prisma.buyerCRM.upsert({
        where: { userId_buyerId: { userId: input.userId, buyerId: dup.id } },
        update: {}, create: { userId: input.userId, buyerId: dup.id },
      });
      resultBuyerIds.push(dup.id);
      continue;
    }

    const buyer = await prisma.buyer.create({
      data: {
        companyName,
        normalizedName: normalizeCompanyName(companyName),
        website: cleanUrl,
        normalizedDomain: domain,
        country: input.targetCountry.trim(),
        city: input.targetCity?.trim() || null,
        businessCategory: input.productCategory?.trim() || null,
        industry: input.industry?.trim() || null,
        buyerType: input.buyerType ?? 'IMPORTER',
        productsHandled: [input.productName.trim()],
        businessEmail,
        publicPhone,
        linkedinUrl: meta?.linkedinUrl ?? null,
        sourceUrl: item.url,
        sourceProvider: providerUsed,
        verificationStatus: 'PENDING',
        rawExtractedData: {
          snippet: item.snippet,
          pageDescription: meta?.description ?? null,
          allEmails: meta?.emails ?? [],
          allPhones: meta?.phones ?? [],
          httpStatus: meta?.httpStatus ?? null,
        },
      },
    });

    await prisma.buyerCRM.create({ data: { buyerId: buyer.id, userId: input.userId } });

    await prisma.buyerActivity.create({
      data: {
        buyerId: buyer.id,
        userId: input.userId,
        action: 'BUYER_DISCOVERED',
        description: `Discovered via ${providerUsed} for "${input.productName}" in ${input.targetCountry}`,
      },
    });

    savedBuyers.push(buyer);
    resultBuyerIds.push(buyer.id);
  }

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
      status: errorMessage && savedBuyers.length === 0 ? 'FAILED' : 'COMPLETED',
      resultsCount: savedBuyers.length,
      duplicatesCount,
      errorMessage,
      durationMs: Date.now() - startedAt,
    },
  });

  if (resultBuyerIds.length > 0) {
    await prisma.discoveryResult.createMany({
      data: resultBuyerIds.map((buyerId) => ({ searchId: searchRecord.id, buyerId })),
      skipDuplicates: true,
    });

    await prisma.notification.create({
      data: {
        userId: input.userId,
        type: 'BUYERS_DISCOVERED',
        title: `${savedBuyers.length} New Buyers Discovered`,
        message: `Found ${savedBuyers.length} buyers for ${input.productName} in ${input.targetCountry} (${duplicatesCount} duplicates skipped).`,
        link: '/buyers',
      },
    });
  }

  return {
    search: searchRecord,
    buyers: savedBuyers,
    duplicatesCount,
    providerUsed,
    errorMessage,
  };
}
