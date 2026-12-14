import { env } from '../config/env.js';

export const IMPORTYETI_US_IMPORT_COMPANIES_ENDPOINT =
  'https://data.importyeti.com/v1.0/powerquery/us-import/companies';

export interface ImportYetiCompanyCandidate {
  companyName: string;
  companyProfileUrl: string;
  companyAddress: string;
  companyWebsiteCandidates: string[];
  companyCountry: 'United States';
  matchingShipmentDocuments: number;
  totalShipmentsOnRecord: number;
  productDescriptions: string[];
  productFilter: string;
}

export interface ImportYetiSearchResult {
  enabled: boolean;
  queried: boolean;
  candidates: ImportYetiCompanyCandidate[];
  rawRows: number;
  rejectedMissingIdentity: number;
  rejectedNoShipmentEvidence: number;
  rejectedCountry: number;
  rejectedCity: number;
  requestCost: number;
  totalCompanies: number;
  creditsRemaining: number | null;
  error: string | null;
  errorCode: string | null;
}

interface SearchOptions {
  apiKey?: string;
  enabled?: boolean;
  productName: string;
  targetCity?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function normalizeLocation(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string' && item.trim()) return [item.trim()];
    const key = asString(asRecord(item).key);
    return key ? [key] : [];
  });
}

function getAddresses(value: unknown): Array<{ address: string; count: number }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string' && item.trim()) return [{ address: item.trim(), count: 0 }];
    const row = asRecord(item);
    const address = asString(row.key);
    return address ? [{ address, count: asNumber(row.doc_count) }] : [];
  });
}

function productFilterFor(productName: string): string {
  const normalized = productName.toLowerCase();
  if (/(cotton|canvas)/.test(normalized) && /(tote|bag|shopping|reusable)/.test(normalized)) {
    return 'cotton AND (tote OR canvas OR reusable OR shopping OR promotional)';
  }
  const terms = productName
    .toLowerCase()
    .replace(/\bindian\b/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length >= 3 && !['the', 'and', 'for', 'from', 'made'].includes(term));
  return terms.length > 1 ? terms.join(' AND ') : (terms[0] ?? productName.trim());
}

function matchesProductDescription(productDescription: string, productName: string): boolean {
  const description = normalizeLocation(productDescription);
  const product = normalizeLocation(productName);
  const isCottonBagProduct = /(cotton|canvas)/.test(product) && /(tote|bag|shopping|reusable)/.test(product);
  if (!isCottonBagProduct) {
    const terms = product.split(' ').filter((term) => term.length >= 3 && !['indian', 'the', 'and'].includes(term));
    return terms.length > 0 && terms.filter((term) => description.includes(term)).length >= Math.min(2, terms.length);
  }
  const groups = [
    ['cotton', 'canvas'],
    ['tote', 'totes', 'shopping', 'reusable', 'promotional', 'carrier'],
    ['bag', 'bags', 'sack', 'sacks', 'carryall'],
  ];
  const hits = groups.filter((group) => group.some((term) => description.includes(term))).length;
  return hits >= 2;
}

function safeCompanyProfileUrl(rawLink: string | null): string | null {
  if (!rawLink) return null;
  const match = rawLink.match(/^\/company\/([a-z0-9][a-z0-9-]*)\/?$/i);
  return match ? 'https://www.importyeti.com/company/' + match[1] : null;
}

function baseResult(enabled: boolean): ImportYetiSearchResult {
  return {
    enabled,
    queried: false,
    candidates: [],
    rawRows: 0,
    rejectedMissingIdentity: 0,
    rejectedNoShipmentEvidence: 0,
    rejectedCountry: 0,
    rejectedCity: 0,
    requestCost: 0,
    totalCompanies: 0,
    creditsRemaining: null,
    error: null,
    errorCode: null,
  };
}

/**
 * Performs one paid ImportYeti US import company query at most. It is never
 * called unless the caller explicitly enables the integration and supplies
 * the API key. The key is sent only in the IYApiKey header.
 */
export async function searchImportYetiUsImporters(options: SearchOptions): Promise<ImportYetiSearchResult> {
  const enabled = options.enabled === true && Boolean(options.apiKey?.trim());
  const result = baseResult(enabled);
  if (!enabled) {
    result.errorCode = options.enabled ? 'MISSING_API_KEY' : 'DISABLED';
    result.error = options.enabled ? 'ImportYeti is enabled but no API key is configured.' : null;
    return result;
  }

  const productFilter = productFilterFor(options.productName);
  const url = new URL(IMPORTYETI_US_IMPORT_COMPANIES_ENDPOINT);
  url.searchParams.set('page_size', '10');
  url.searchParams.set('product_description', productFilter);
  url.searchParams.set('start_date', '01/01/2024');

  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        IYApiKey: options.apiKey!,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? env.DISCOVERY_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    result.errorCode = error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR';
    result.error = error instanceof Error && error.name === 'TimeoutError'
      ? 'ImportYeti request timed out.'
      : 'ImportYeti could not be reached.';
    return result;
  }

  result.queried = true;
  if (!response.ok) {
    result.errorCode = response.status === 401 ? 'AUTHENTICATION_FAILED'
      : response.status === 403 ? 'CREDITS_EXHAUSTED_OR_FORBIDDEN'
      : response.status === 429 ? 'RATE_LIMITED'
      : 'HTTP_' + response.status;
    result.error = response.status === 401
      ? 'ImportYeti rejected the configured API credentials.'
      : response.status === 403
        ? 'ImportYeti denied the request; check account permissions and available data credits.'
        : response.status === 429
          ? 'ImportYeti rate limit reached.'
          : 'ImportYeti returned HTTP ' + response.status + '.';
    return result;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    result.errorCode = 'INVALID_RESPONSE';
    result.error = 'ImportYeti returned an invalid JSON response.';
    return result;
  }

  const envelope = asRecord(payload);
  const dataEnvelope = asRecord(envelope.data);
  if (!Array.isArray(dataEnvelope.data)) {
    result.errorCode = 'INVALID_RESPONSE';
    result.error = 'ImportYeti response did not contain the documented data.data records.';
    return result;
  }

  result.requestCost = asNumber(envelope.requestCost);
  result.creditsRemaining = typeof envelope.creditsRemaining === 'number'
    ? envelope.creditsRemaining
    : null;
  result.totalCompanies = asNumber(dataEnvelope.totalCompanies);
  result.rawRows = dataEnvelope.data.length;

  for (const rawRow of dataEnvelope.data) {
    const row = asRecord(rawRow);
    const companyName = asString(row.key) ?? asString(row.company_name);
    const profileUrl = safeCompanyProfileUrl(asString(row.company_link));
    if (!companyName || !profileUrl) {
      result.rejectedMissingIdentity++;
      continue;
    }

    const shipmentCount = asNumber(row.doc_count);
    if (shipmentCount <= 0) {
      result.rejectedNoShipmentEvidence++;
      continue;
    }

    if ((asString(row.company_country_code) ?? '').toUpperCase() !== 'US') {
      result.rejectedCountry++;
      continue;
    }

    const addresses = getAddresses(row.company_address);
    const matchingAddress = options.targetCity
      ? addresses
          .filter((entry) => normalizeLocation(entry.address).includes(' ' + normalizeLocation(options.targetCity!) + ' '))
          .sort((a, b) => b.count - a.count)[0]
      : [...addresses].sort((a, b) => b.count - a.count)[0];

    if (options.targetCity && !matchingAddress) {
      result.rejectedCity++;
      continue;
    }

    const rawDescriptions = asStringList(row.product_descriptions ?? row.product_description);
    if (rawDescriptions.length === 0 || !rawDescriptions.some((description) => matchesProductDescription(description, options.productName))) {
      result.rejectedNoShipmentEvidence++;
      continue;
    }

    result.candidates.push({
      companyName,
      companyProfileUrl: profileUrl,
      companyAddress: matchingAddress?.address ?? '',
      companyWebsiteCandidates: asStringList(row.company_website),
      companyCountry: 'United States',
      matchingShipmentDocuments: shipmentCount,
      totalShipmentsOnRecord: asNumber(row.total_shipments),
      productDescriptions: rawDescriptions,
      productFilter,
    });
  }

  return result;
}
