import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockGenerateContent,
  mockSafeFetchPublicUrl,
  mockBuyerFindFirst,
  mockBuyerFindMany,
  mockBuyerCreate,
  mockBuyerCRMUpsert,
  mockBuyerCRMCreate,
  mockBuyerActivityCreate,
  mockDiscoverySearchCreate,
  mockDiscoveryResultCreateMany,
  mockNotificationCreate,
} = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
  mockSafeFetchPublicUrl: vi.fn(),
  mockBuyerFindFirst: vi.fn(),
  mockBuyerFindMany: vi.fn(),
  mockBuyerCreate: vi.fn(),
  mockBuyerCRMUpsert: vi.fn(),
  mockBuyerCRMCreate: vi.fn(),
  mockBuyerActivityCreate: vi.fn(),
  mockDiscoverySearchCreate: vi.fn(),
  mockDiscoveryResultCreateMany: vi.fn(),
  mockNotificationCreate: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(() => ({ models: { generateContent: mockGenerateContent } })),
}));

vi.mock('../src/utils/safe-fetch.js', () => ({
  safeFetchPublicUrl: mockSafeFetchPublicUrl,
}));

vi.mock('../src/config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    GEMINI_API_KEY: 'unit-test-placeholder',
    GEMINI_MODEL: 'gemini-2.5-flash',
    SERPER_API_KEY: 'unit-test-placeholder',
    SERPAPI_KEY: '',
    DISCOVERY_MAX_RESULTS_PER_RUN: 25,
    DISCOVERY_REQUEST_TIMEOUT_MS: 10000,
    DISCOVERY_MIN_CONFIDENCE_SCORE: 60,
    DISCOVERY_MAX_HTML_BYTES: 524288,
    DISCOVERY_CLASSIFICATION_BATCH_SIZE: 8,
  },
  integrationAvailability: { gemini: true, gmail: false, serper: true, serpapi: false, supabase: false },
}));

vi.mock('../src/config/prisma.js', () => ({
  prisma: {
    buyer: { findFirst: mockBuyerFindFirst, findMany: mockBuyerFindMany, create: mockBuyerCreate },
    buyerCRM: { upsert: mockBuyerCRMUpsert, create: mockBuyerCRMCreate },
    buyerActivity: { create: mockBuyerActivityCreate },
    discoverySearch: { create: mockDiscoverySearchCreate },
    discoveryResult: { createMany: mockDiscoveryResultCreateMany },
    notification: { create: mockNotificationCreate },
  },
}));

import { resolveOfficialWebsite, runBuyerDiscovery } from '../src/services/discovery.service.js';

function htmlRes(text: string, status = 200): Response {
  return new Response(text, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

describe('Buyer Discovery Quality Pipeline', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchSpy = vi.spyOn(globalThis, 'fetch');
    mockBuyerFindFirst.mockResolvedValue(null);
    let seq = 0;
    mockBuyerCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: `b_${++seq}`, ...data }));
    mockBuyerCRMUpsert.mockResolvedValue({});
    mockBuyerCRMCreate.mockResolvedValue({});
    mockBuyerActivityCreate.mockResolvedValue({});
    mockDiscoverySearchCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 's_1', ...data }));
    mockDiscoveryResultCreateMany.mockResolvedValue({ count: 0 });
    mockNotificationCreate.mockResolvedValue({});
  });

  it('qualifies genuine importers and potential distributors (even without email/phone), excludes non-buyers, and records accurate history counts', async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({
          organic: [
            { title: 'Nordic Spice Importers GmbH', link: 'https://nordicspice.example', snippet: 'Imports bulk turmeric into Hamburg.' },
            { title: 'Alpine Food Distributors AG', link: 'https://alpinefoods.example', snippet: 'Wholesale distributor sourcing bulk spices.' },
            { title: 'India Turmeric Export Factory', link: 'https://indiaspicefactory.example', snippet: 'Manufacturer and exporter of turmeric.' },
            { title: 'Turmeric Suppliers Directory', link: 'https://b2bdir.example/turmeric', snippet: 'B2B suppliers directory.' },
            { title: 'Germany Import Data Provider', link: 'https://tradedata.example/turmeric', snippet: 'Download shipment customs data.' },
            { title: 'Top 10 Turmeric Guide', link: 'https://spicenews.example/blog/top-10', snippet: 'Informational blog post.' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    mockSafeFetchPublicUrl.mockImplementation(async (url: string) => {
      if (url.includes('nordicspice')) return htmlRes('Nordic Spice Importers GmbH imports bulk spices.');
      if (url.includes('alpinefoods')) return htmlRes('Alpine Food Distributors AG contact buy@alpinefoods.example');
      return htmlRes('Page content');
    });

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        results: [
          { index: 0, companyName: 'Nordic Spice Importers GmbH', officialWebsite: 'https://nordicspice.example', entityType: 'IMPORTER', buyerSuitability: 'BUYER', confidenceScore: 91, evidence: 'Imports bulk spices into Hamburg.', publicInfo: ['Hamburg'], missingInfo: ['Email', 'Phone'], isGenericOrArticlePage: false },
          { index: 1, companyName: 'Alpine Food Distributors AG', officialWebsite: 'https://alpinefoods.example', entityType: 'DISTRIBUTOR', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 76, evidence: 'Distributor sourcing bulk culinary goods.', publicInfo: ['Email: buy@alpinefoods.example'], missingInfo: [], isGenericOrArticlePage: false },
          { index: 2, companyName: 'India Turmeric Export Factory', officialWebsite: 'https://indiaspicefactory.example', entityType: 'MANUFACTURER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 88, evidence: 'Manufacturer/exporter with no buying evidence.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false },
          { index: 3, companyName: null, officialWebsite: null, entityType: 'DIRECTORY', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 95, evidence: 'B2B directory.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false },
          { index: 4, companyName: 'TradeData', officialWebsite: null, entityType: 'DATA_PROVIDER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 96, evidence: 'Import-data provider.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false },
          { index: 5, companyName: null, officialWebsite: null, entityType: 'UNKNOWN', buyerSuitability: 'UNKNOWN', confidenceScore: 15, evidence: 'Blog article with unknown company.', publicInfo: [], missingInfo: ['Company identity'], isGenericOrArticlePage: true },
        ],
      }),
    });

    const res = await runBuyerDiscovery({ productName: 'Turmeric', targetCountry: 'Germany', buyerType: 'IMPORTER', userId: 'user_1' });
    expect(res.buyers).toHaveLength(2);
    expect(res.qualifiedBuyers).toHaveLength(1);
    expect(res.potentialBuyers).toHaveLength(1);
    expect(res.excludedCandidates).toHaveLength(4);
    expect(res.qualifiedBuyers[0].buyer.businessEmail).toBeNull();
    expect(res.qualifiedBuyers[0].buyer.verificationStatus).toBe('PENDING');
    expect(res.search.resultsCount).toBe(2);
    expect(res.counts.rawSearchResults).toBe(6);
    expect(res.counts.totalSavedBuyers).toBe(2);
  });

  it('skips duplicate buyers and links existing buyer to caller BuyerCRM', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ organic: [{ title: 'Nordic Spice', link: 'https://nordicspice.example', snippet: 'Importer' }] }), { status: 200 }));
    mockSafeFetchPublicUrl.mockResolvedValue(htmlRes('Nordic Spice Importer'));
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        results: [{ index: 0, companyName: 'Nordic Spice Importers GmbH', officialWebsite: 'https://nordicspice.example', entityType: 'IMPORTER', buyerSuitability: 'BUYER', confidenceScore: 90, evidence: 'Importer.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false }],
      }),
    });
    mockBuyerFindFirst.mockResolvedValue({ id: 'existing_1', companyName: 'Nordic Spice Importers GmbH', normalizedDomain: 'nordicspice.example', businessEmail: null, verificationStatus: 'VERIFIED' });

    const res = await runBuyerDiscovery({ productName: 'Turmeric', targetCountry: 'Germany', userId: 'user_2' });
    expect(res.buyers).toHaveLength(0);
    expect(res.duplicatesCount).toBe(1);
    expect(mockBuyerCreate).not.toHaveBeenCalled();
    expect(mockBuyerCRMUpsert).toHaveBeenCalledWith(expect.objectContaining({ where: { userId_buyerId: { userId: 'user_2', buyerId: 'existing_1' } } }));
  });

  it('handles Gemini invalid JSON and timeout without saving candidates as buyers', async () => {
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ organic: [{ title: 'Co', link: 'https://co.example', snippet: 'Snippet' }] }), { status: 200 }));
    mockSafeFetchPublicUrl.mockImplementation(async () => htmlRes('Body'));

    mockGenerateContent.mockResolvedValueOnce({ text: 'bad-json{' });
    const invalidRes = await runBuyerDiscovery({ productName: 'Turmeric', targetCountry: 'Germany', userId: 'user_1' });
    expect(invalidRes.buyers).toHaveLength(0);
    expect(invalidRes.classificationFailures).toHaveLength(1);
    expect(invalidRes.search.status).toBe('FAILED');

    mockGenerateContent.mockRejectedValueOnce(new Error('Gemini API request timeout'));
    const timeoutRes = await runBuyerDiscovery({ productName: 'Turmeric', targetCountry: 'Germany', userId: 'user_1' });
    expect(timeoutRes.buyers).toHaveLength(0);
    expect(timeoutRes.classificationFailures).toHaveLength(1);
    expect(timeoutRes.classificationFailures[0].error).toContain('timed out');
    expect(mockBuyerCreate).not.toHaveBeenCalled();
  });

  it('does not promote unrelated sourceUrl to officialWebsite when Gemini returns null, and preserves requested buyerType for qualified OTHER entities', async () => {
    expect(
      resolveOfficialWebsite(
        {
          companyName: 'Alpine Spice Trading',
          officialWebsite: null,
          entityType: 'IMPORTER',
          buyerSuitability: 'BUYER',
          confidenceScore: 85,
          evidence: 'Mentioned in trade news.',
          publicInfo: [],
          missingInfo: [],
          sourceUrl: 'https://unrelated-news-portal.example/story/123',
          isGenericOrArticlePage: false,
        },
        'https://unrelated-news-portal.example/story/123',
        'Trade Story',
        { siteName: 'Trade News Portal', emails: ['editor@unrelated-news-portal.example'], httpStatus: 200 },
      ),
    ).toBeNull();

    expect(
      resolveOfficialWebsite(
        {
          companyName: 'Alpine Spice Trading',
          officialWebsite: null,
          entityType: 'IMPORTER',
          buyerSuitability: 'BUYER',
          confidenceScore: 85,
          evidence: 'Official company page.',
          publicInfo: [],
          missingInfo: [],
          sourceUrl: 'https://alpinespice.example/about',
          isGenericOrArticlePage: false,
        },
        'https://alpinespice.example/about',
        'Alpine Spice Trading',
        { siteName: 'Alpine Spice Trading', emails: [], httpStatus: 200 },
      ),
    ).toBe('https://alpinespice.example/about');

    fetchSpy.mockImplementation(async () =>
      new Response(
        JSON.stringify({
          organic: [
            { title: 'Global Sourcing Partners', link: 'https://trade-press.example/profile/gsp', snippet: 'Procurement house buying bulk spices.' },
          ],
        }),
        { status: 200 },
      ),
    );
    mockSafeFetchPublicUrl.mockImplementation(async () => htmlRes('Trade Press profile'));
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        results: [
          {
            index: 0,
            companyName: 'Global Sourcing Partners',
            officialWebsite: null,
            entityType: 'OTHER',
            buyerSuitability: 'BUYER',
            confidenceScore: 82,
            evidence: 'Confirmed international procurement house buying spices.',
            publicInfo: [],
            missingInfo: ['Official website'],
            isGenericOrArticlePage: false,
          },
        ],
      }),
    });

    const res = await runBuyerDiscovery({
      productName: 'Turmeric',
      targetCountry: 'UAE',
      buyerType: 'PROCUREMENT_COMPANY',
      userId: 'user_1',
    });
    expect(res.buyers).toHaveLength(1);
    expect(res.buyers[0].buyerType).toBe('PROCUREMENT_COMPANY');
    expect(res.buyers[0].website).toBeNull();
    expect(res.buyers[0].sourceUrl).toBe('https://trade-press.example/profile/gsp');
  });
});
