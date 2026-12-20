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
  mockSearchImportYetiUsImporters,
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
  mockSearchImportYetiUsImporters: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function GoogleGenAIMock() {
    return { models: { generateContent: mockGenerateContent } };
  }),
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
    IMPORTYETI_API_KEY: '',
    IMPORTYETI_ENABLED: false,
    DISCOVERY_MAX_RESULTS_PER_RUN: 25,
    DISCOVERY_REQUEST_TIMEOUT_MS: 10000,
    DISCOVERY_MIN_CONFIDENCE_SCORE: 60,
    DISCOVERY_MAX_HTML_BYTES: 524288,
    DISCOVERY_CLASSIFICATION_BATCH_SIZE: 8,
  },
  integrationAvailability: { gemini: true, gmail: false, serper: true, serpapi: false, importyeti: false, supabase: false },
}));

vi.mock('../src/services/importyeti.service.js', () => ({
  searchImportYetiUsImporters: mockSearchImportYetiUsImporters,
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

import { env, integrationAvailability } from '../src/config/env.js';
import {
  buildSearchQueries,
  buildSerperLocation,
  extractCompanyMetadataFromUrl,
  extractPublicContacts,
  hasExplicitCompanyCityEvidence,
  resolveCountryCode,
  resolveOfficialWebsite,
  runBuyerDiscovery,
} from '../src/services/discovery.service.js';
import { classifySearchCandidatesBatch, evaluateBuyerQualification, findPrimaryCountryMismatch, hasExplicitImportActivityEvidence } from '../src/services/discovery-classifier.service.js';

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
    mockSearchImportYetiUsImporters.mockReset().mockResolvedValue({
      enabled: false, queried: false, candidates: [], rawRows: 0,
      rejectedMissingIdentity: 0, rejectedNoShipmentEvidence: 0, rejectedCountry: 0, rejectedCity: 0,
      requestCost: 0, totalCompanies: 0, creditsRemaining: null, error: null, errorCode: 'DISABLED',
    });
    Object.assign(env as unknown as Record<string, unknown>, { IMPORTYETI_API_KEY: '', IMPORTYETI_ENABLED: false });
    Object.assign(integrationAvailability as unknown as Record<string, unknown>, { importyeti: false });
  });

  it('uses only same-origin contact pages and records the actual contact source', async () => {
    mockSafeFetchPublicUrl.mockResolvedValueOnce(htmlRes(
      '<a href="https://elsewhere.test/contact">External</a><a href="/contact?from=menu">Contact</a><a href="/contact#map">Map</a>',
    )).mockResolvedValueOnce(htmlRes(
      '<address>Chicago, IL 60601</address><p>Phone: +1 312 555 0101</p><a href="mailto:hello@cotton.test">Email</a>',
    ));
    const data = await extractPublicContacts('https://cotton.test/');
    expect(mockSafeFetchPublicUrl).toHaveBeenCalledTimes(2);
    expect(data.emailSource).toBe('https://cotton.test/contact');
    expect(data.phoneSource).toBe(data.emailSource);
    expect(data.phones).toEqual(['+1 312 555 0101']);
    expect(data.emails).toEqual(['hello@cotton.test']);
    expect(data.locationText).toContain('Chicago');
  });

  it('stops an unconfirmed city result before CRM writes even if a shipment goes to Chicago', async () => {
    const input = { productName: 'Indian Cotton Tote Bags', targetCountry: 'USA', targetCity: 'Chicago',
      buyerType: 'IMPORTER' as const, cityOnly: true, userId: 'user_1' };
    const queries = buildSearchQueries(input);
    expect(queries).toHaveLength(6);
    expect(queries.every(query => query.includes('Chicago'))).toBe(true);
    const text = 'We import cotton tote bags into the USA and ship to Chicago. Our office is based in Syracuse.';
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ organic: [
      { title: 'Cotton Trading', link: 'https://cotton.test/', snippet: text },
    ] })));
    mockSafeFetchPublicUrl.mockImplementation(async () => htmlRes(text));
    mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({ results: [{
      index: 0, companyName: 'Cotton Trading', officialWebsite: 'https://cotton.test/', entityType: 'IMPORTER',
      buyerSuitability: 'BUYER', confidenceScore: 95, evidence: text, publicInfo: [], missingInfo: [], isGenericOrArticlePage: false,
    }] }) });
    const result = await runBuyerDiscovery(input);
    expect(result.excludedCandidates[0].exclusionReason).toContain('location in Chicago');
    expect(result.buyers).toHaveLength(0);
    expect(mockBuyerCreate).not.toHaveBeenCalled();
    expect(mockBuyerCRMUpsert).not.toHaveBeenCalled();
  });

  it('qualifies genuine importers and potential distributors (even without email/phone), excludes non-buyers, and records accurate history counts', async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({
          organic: [
            { title: 'Nordic Spice Importers GmbH', link: 'https://nordicspice.example', snippet: 'Imports bulk turmeric into Germany.' },
            { title: 'Alpine Food Distributors AG', link: 'https://alpinefoods.example', snippet: 'Wholesale distributor purchasing bulk turmeric for German buyers.' },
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
      if (url.includes('nordicspice')) return htmlRes('Nordic Spice Importers GmbH imports bulk turmeric into Germany.');
      if (url.includes('alpinefoods')) return htmlRes('Alpine Food Distributors AG purchases bulk turmeric for wholesale distribution in Germany. Contact buy@alpinefoods.example');
      return htmlRes('Page content');
    });

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        results: [
          { index: 0, companyName: 'Nordic Spice Importers GmbH', officialWebsite: 'https://nordicspice.example', entityType: 'IMPORTER', buyerSuitability: 'BUYER', confidenceScore: 91, evidence: 'Imports bulk spices into Hamburg.', publicInfo: ['Hamburg'], missingInfo: ['Email', 'Phone'], isGenericOrArticlePage: false },
          { index: 1, companyName: 'Alpine Food Distributors AG', officialWebsite: 'https://alpinefoods.example', entityType: 'DISTRIBUTOR', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 76, evidence: 'Distributor importing bulk culinary spices for wholesale distribution.', publicInfo: ['Imports bulk culinary spices', 'Email: buy@alpinefoods.example'], missingInfo: [], isGenericOrArticlePage: false },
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
    expect(mockNotificationCreate.mock.calls[0][0].data.message).toContain('1 qualified and 1 awaiting review');
    expect(res.counts.rawSearchResults).toBe(6);
    expect(res.counts.totalSavedBuyers).toBe(2);
  });

  it('reserves the company limit for credible leads after directory and supplier filtering', async () => {
    const links = ['https://www.thomasnet.com/suppliers', 'https://www.amazon.ca/bags',
      'https://www.seair.co.in/data', 'https://totebagfactory.com', 'https://guide.example/blog/bags',
      'https://windycity.example'];
    let index = 0;
    fetchSpy.mockImplementation(async () => {
      const link = links[index++];
      const snippet = link === links[5] ? 'We import cotton tote bags into the U.S. market.' : 'Cotton bags';
      return Response.json({ organic: [{ title: 'Cotton bags', link, snippet }] });
    });
    mockSafeFetchPublicUrl.mockImplementation(async () => htmlRes('We import cotton tote bags into the U.S. market.'));
    mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({ results: [{
      index: 0, companyName: 'Windy City', officialWebsite: links[5], entityType: 'IMPORTER',
      buyerSuitability: 'BUYER', confidenceScore: 89, evidence: 'Imports cotton totes.',
    }] }) });
    const result = await runBuyerDiscovery({ productName: 'Indian Cotton Tote Bags', targetCountry: 'USA',
      targetCity: 'Chicago', industry: 'Promotional Packaging', maxResults: 1, userId: 'user_1' });
    expect(result.diagnostics.fetchedPages).toBe(1);
    expect(result.qualifiedBuyers[0].buyer.sourceUrl).toBe(links[5]);
    expect(result.qualifiedBuyers[0].buyer.city).toBeNull();
    expect(result.excludedCandidates).toHaveLength(4);
    expect(result.classificationFailures).toEqual([]);
  });

  it('does not use bag synonyms for unrelated cotton products', () => {
    expect(hasExplicitImportActivityEvidence('We import cotton tote bags into the U.S. market.', 'Cotton fabric', 'USA')).toBe(false);
    expect(hasExplicitImportActivityEvidence('We do not import cotton bags into the USA.', 'Cotton bags', 'USA')).toBe(false);
  });

  it('persists licensed US shipment matches as pending-verification importers without fabricating website or contact details', async () => {
    Object.assign(env as unknown as Record<string, unknown>, { IMPORTYETI_API_KEY: 'unit-test-only-not-a-real-key', IMPORTYETI_ENABLED: true });
    Object.assign(integrationAvailability as unknown as Record<string, unknown>, { importyeti: true });
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ organic: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    mockSearchImportYetiUsImporters.mockResolvedValueOnce({
      enabled: true,
      queried: true,
      candidates: [{
        companyName: 'Chicago Cotton Goods LLC',
        companyProfileUrl: 'https://www.importyeti.com/company/chicago-cotton-goods',
        companyAddress: '123 West Lake Street Chicago IL 60601 United States',
        companyWebsiteCandidates: ['chicagocottongoods.example'],
        companyCountry: 'United States',
        matchingShipmentDocuments: 14,
        totalShipmentsOnRecord: 76,
        productDescriptions: ['Cotton reusable tote bags'],
        productFilter: 'cotton AND (tote OR canvas OR reusable)',
      }],
      rawRows: 1, rejectedMissingIdentity: 0, rejectedNoShipmentEvidence: 0, rejectedCountry: 0, rejectedCity: 0,
      requestCost: 1, totalCompanies: 1, creditsRemaining: 99, error: null, errorCode: null,
    });

    const result = await runBuyerDiscovery({
      productName: 'Indian Cotton Tote Bags',
      productCategory: 'Textile & Retail',
      targetCountry: 'United States',
      targetCity: 'Chicago',
      buyerType: 'IMPORTER',
      userId: 'user_1',
    });

    expect(mockSearchImportYetiUsImporters).toHaveBeenCalledTimes(1);
    expect(result.qualifiedBuyers).toHaveLength(1);
    expect(result.qualifiedBuyers[0].classification.confidenceScore).toBeNull();
    expect(result.qualifiedBuyers[0].buyer.verificationStatus).toBe('PENDING');
    expect(result.diagnostics.licensedShipmentProvider).toMatchObject({ queried: true, rawRows: 1, accepted: 1, requestCost: 1, creditsRemaining: 99 });

    const created = mockBuyerCreate.mock.calls[0]?.[0]?.data as Record<string, unknown>;
    expect(created).toMatchObject({
      companyName: 'Chicago Cotton Goods LLC',
      website: null,
      normalizedDomain: null,
      country: 'United States',
      city: 'Chicago',
      buyerType: 'IMPORTER',
      businessEmail: null,
      publicPhone: null,
      sourceProvider: 'importyeti_api',
      sourceUrl: 'https://www.importyeti.com/company/chicago-cotton-goods',
      verificationStatus: 'PENDING',
    });
    const raw = created.rawExtractedData as { evidenceProvenance: Record<string, unknown>; classification: Record<string, unknown> };
    expect(raw.evidenceProvenance).toMatchObject({
      sourceProvider: 'importyeti_api',
      matchingShipmentDocuments: 14,
      requestedCountry: 'United States',
      requestedCity: 'Chicago',
      importActivityEvidence: true,
    });
    expect(raw.evidenceProvenance.providerCompanyWebsiteCandidates).toEqual(['chicagocottongoods.example']);
    expect(raw.classification.confidenceScore).toBeNull();
    expect(JSON.stringify(raw)).not.toContain('unit-test-only-not-a-real-key');
  });
  it('rejects Nordstrom and Michaels from an IMPORTER search when pages only show retail stock/catalogue activity', async () => {
    const organic = [
      {
        title: 'Nordstrom',
        link: 'https://www.nordstrom.com',
        snippet: 'A major US retailer selling cotton blend tote bags from various brands.',
      },
      {
        title: 'Michaels',
        link: 'https://www.michaels.com',
        snippet: 'Arts and crafts retail chain stocking tote bags and carryalls.',
      },
    ];

    fetchSpy.mockImplementation(async () =>
      new Response(JSON.stringify({ organic }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    mockSafeFetchPublicUrl.mockImplementation(async (url: string) => {
      if (url.includes('nordstrom')) {
        return htmlRes('Nordstrom is a major US retailer that sells cotton blend tote bags from various brands.');
      }
      return htmlRes('Michaels is an arts and crafts retailer that stocks tote bags and carryalls.');
    });
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        results: [
          {
            index: 0,
            companyName: 'Nordstrom',
            officialWebsite: 'https://www.nordstrom.com',
            entityType: 'RETAILER',
            buyerSuitability: 'POTENTIAL_BUYER',
            confidenceScore: 90,
            evidence: 'Major US retailer that sells cotton blend tote bags from various brands.',
            publicInfo: ['Sells cotton blend tote bags from various brands.'],
            missingInfo: ['Import activity', 'Public email', 'Public phone'],
            isGenericOrArticlePage: false,
          },
          {
            index: 1,
            companyName: 'Michaels',
            officialWebsite: 'https://www.michaels.com',
            entityType: 'RETAILER',
            buyerSuitability: 'POTENTIAL_BUYER',
            confidenceScore: 90,
            evidence: 'Arts and crafts retail chain that stocks tote bags and carryalls.',
            publicInfo: ['Stocks tote bags and carryalls.'],
            missingInfo: ['Import activity', 'Public email', 'Public phone'],
            isGenericOrArticlePage: false,
          },
        ],
      }),
    });

    const result = await runBuyerDiscovery({
      productName: 'Indian Cotton Tote Bags',
      targetCountry: 'United States',
      targetCity: 'Chicago',
      buyerType: 'IMPORTER',
      userId: 'user_1',
    });

    expect(result.buyers).toHaveLength(0);
    expect(result.qualifiedBuyers).toHaveLength(0);
    expect(result.potentialBuyers).toHaveLength(0);
    expect(result.excludedCandidates).toHaveLength(2);
    expect(result.excludedCandidates.map((item) => item.companyName)).toEqual(['Nordstrom', 'Michaels']);
    expect(result.excludedCandidates.every((item) => item.exclusionReason.includes('source-backed import evidence'))).toBe(true);
    expect(mockBuyerCreate).not.toHaveBeenCalled();
  });

  it('skips duplicate buyers and links existing buyer to caller BuyerCRM', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ organic: [{ title: 'Nordic Spice', link: 'https://nordicspice.example', snippet: 'Imports bulk turmeric into Germany.' }] }), { status: 200 }));
    mockSafeFetchPublicUrl.mockResolvedValue(htmlRes('Nordic Spice imports bulk turmeric into Germany.'));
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

  it('retains valid nonzero indexes while rejecting invalid and duplicate AI results', async () => {
    const entry = { index: 8, companyName: 'Sample Test', officialWebsite: null, entityType: 'IMPORTER',
      buyerSuitability: 'BUYER', confidenceScore: 85, evidence: 'Imports cotton bags.' };
    mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({ results: [
      entry, { ...entry, index: 9, confidenceScore: 999 }, { ...entry, index: 10 }, { ...entry, index: 10 },
    ] }) });
    const result = await classifySearchCandidatesBatch([8, 9, 10].map(index => ({
      index, title: 'Supplier', sourceUrl: 'https://company' + index + '.example', snippet: '',
      pageTitle: null, pageDescription: null, pageTextExcerpt: null, siteName: null,
      isKnownDirectoryHost: false, isKnownDataProviderHost: false,
    })), { productName: 'Cotton bags', targetCountry: 'USA' });
    expect([...result.classified.keys()]).toEqual([8]);
    expect(result.failures).toHaveLength(2);
  });

  it('retries a transient Gemini 503 and classifies the batch when service recovers', async () => {
    vi.useFakeTimers();
    try {
      mockGenerateContent
        .mockRejectedValueOnce(new Error('got status: 503 Service Unavailable; status: UNAVAILABLE'))
        .mockResolvedValueOnce({
          text: JSON.stringify({
            results: [
              {
                index: 0,
                companyName: 'Windy City Importers',
                officialWebsite: 'https://windycityimporters.example',
                entityType: 'IMPORTER',
                buyerSuitability: 'BUYER',
                confidenceScore: 88,
                evidence: 'Imports cotton tote bags for US buyers.',
                publicInfo: ['Chicago'],
                missingInfo: [],
                isGenericOrArticlePage: false,
              },
            ],
          }),
        });

      const pending = classifySearchCandidatesBatch(
        [{
          index: 0,
          title: 'Windy City Importers',
          sourceUrl: 'https://windycityimporters.example',
          snippet: 'Imports cotton tote bags in Chicago, USA.',
          pageTitle: null,
          pageDescription: null,
          pageTextExcerpt: null,
          siteName: null,
          isKnownDirectoryHost: false,
          isKnownDataProviderHost: false,
        }],
        { productName: 'Cotton Tote Bags', targetCountry: 'USA', targetCity: 'Chicago', buyerType: 'IMPORTER' },
      );

      await vi.advanceTimersByTimeAsync(1_000);
      const result = await pending;

      expect(mockGenerateContent).toHaveBeenCalledTimes(2);
      expect(result.failures).toHaveLength(0);
      expect(result.classified.get(0)?.companyName).toBe('Windy City Importers');
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops after three Gemini 503 attempts and returns a clear temporary-unavailability error', async () => {
    vi.useFakeTimers();
    try {
      mockGenerateContent.mockRejectedValue(
        new Error('got status: 503 Service Unavailable; status: UNAVAILABLE; high demand'),
      );

      const pending = classifySearchCandidatesBatch(
        [{
          index: 0,
          title: 'Windy City Importers',
          sourceUrl: 'https://windycityimporters.example',
          snippet: 'Imports cotton tote bags in Chicago, USA.',
          pageTitle: null,
          pageDescription: null,
          pageTextExcerpt: null,
          siteName: null,
          isKnownDirectoryHost: false,
          isKnownDataProviderHost: false,
        }],
        { productName: 'Cotton Tote Bags', targetCountry: 'USA', targetCity: 'Chicago', buyerType: 'IMPORTER' },
      );

      await vi.advanceTimersByTimeAsync(3_000);
      const result = await pending;

      expect(mockGenerateContent).toHaveBeenCalledTimes(3);
      expect(result.classified.size).toBe(0);
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0].error).toContain('temporarily unavailable due to high demand');
    } finally {
      vi.useRealTimers();
    }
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

  it('excludes navigation/header/footer boilerplate and expands pageTextExcerpt up to 3500 characters', async () => {
    const navNoise = 'Home Products About Contact '.repeat(30);
    const mainContent = 'We import organic cotton tote bags in bulk for US retail distribution. '.repeat(60);
    mockSafeFetchPublicUrl.mockResolvedValueOnce(
      htmlRes(
        `<html><body><header>${navNoise}</header><nav>${navNoise}</nav><main><p>${mainContent}</p></main><footer>Copyright 2026</footer></body></html>`,
      ),
    );

    const meta = await extractCompanyMetadataFromUrl('https://buyer.example');
    expect(meta.pageTextExcerpt).not.toBeNull();
    expect(meta.pageTextExcerpt!.startsWith('We import organic cotton tote bags')).toBe(true);
    expect(meta.pageTextExcerpt!.length).toBeGreaterThan(1500);
    expect(meta.pageTextExcerpt!.length).toBeLessThanOrEqual(3500);
  });

  it('generates six buyer-focused queries with a USA-wide fallback and maps USA/Chicago search terms', () => {
    const queries = buildSearchQueries({
      productName: 'Indian Cotton Tote Bags',
      productCategory: 'Textile & Retail',
      targetCountry: 'USA',
      targetCity: 'Chicago',
      buyerType: 'IMPORTER',
      industry: 'Promotional Packaging',
      keywords: ['reusable bags', 'bulk'],
    });

    expect(queries).toHaveLength(6);
    expect(queries[0]).toContain('"Cotton Tote Bags"');
    expect(queries[0]).not.toContain('"Indian Cotton Tote Bags"');
    expect(queries[0]).toContain('Chicago');
    expect(queries[0]).toContain('USA');
    expect(queries[0]).toContain('"importing"');
    expect(queries[1]).toContain('"purchasing manager"');
    expect(queries[1]).toContain('"category buyer"');
    expect(queries[1]).toContain('Chicago');
    expect(queries[2]).toContain('"cotton shopping bags"');
    expect(queries[2]).toContain('"cotton bags"');
    expect(queries[2]).toContain('USA');
    expect(queries[2]).not.toContain('Chicago');
    expect(queries[3]).toContain('"importers"');
    expect(queries[3]).not.toContain('"retail buyer"');
    expect(queries[4]).toContain('"corporate gifting"');
    expect(queries[0]).toContain('-site:alibaba.com');
    expect(queries[0]).toContain('-site:thomasnet.com');
    expect(queries[0]).toContain('-site:exporthub.com');
    expect(queries[0]).not.toContain('-site:importgenius.com');
    expect(queries[0].length).toBeLessThan(650);
    expect(queries[0]).toContain('-filetype:pdf');
    expect(queries[5]).toContain('"Promotional Packaging"');
    expect(queries[5]).toContain('"reusable bags"');
    expect(queries[5]).not.toContain('bulk');
    expect(queries[5]).not.toContain('"Textile & Retail"');

    const singleContext = buildSearchQueries({
      productName: 'Cotton Tote Bags',
      productCategory: 'Textile & Retail',
      targetCountry: 'USA',
    });
    expect(singleContext[3]).toContain('"importers"');
    expect(singleContext[3]).not.toContain('"retail buyer"');
    expect(singleContext[3]).not.toContain('"Textile & Retail"');
    expect(singleContext[3]).not.toContain('bulk');

    expect(resolveCountryCode('USA')).toBe('us');
    expect(resolveCountryCode('Unknownlandia')).toBeUndefined();
    expect(buildSerperLocation('USA', 'Chicago')).toBe('Chicago, Illinois, United States');
  });

  it('uses six Serper queries, sends gl without unsupported location, deduplicates overlapping URLs, and preserves false-positive exclusions', async () => {
    const dirUrl = `https://${'alibaba'}.com/showroom/tote-bags.html`;
    const dataUrl = `https://${'importgenius'}.com/importers/tote-bags`;
    const socialUrl = `https://${'facebook'}.com/totebags`;

    let callIndex = 0;
    fetchSpy.mockImplementation(async () => {
      const idx = callIndex++;
      if (idx === 0) {
        return new Response(
          JSON.stringify({
            organic: [
              { title: 'Midwest Eco Bags Co', link: 'https://midwestecobags.example', snippet: 'Imports cotton tote bags in Chicago, USA.' },
              { title: 'Directory Listing', link: dirUrl, snippet: 'Suppliers directory.' },
            ],
          }),
          { status: 200 },
        );
      }
      if (idx === 1) {
        return new Response(
          JSON.stringify({
            organic: [
              { title: 'Midwest Eco Bags Wholesale', link: 'https://midwestecobags.example/wholesale', snippet: 'Wholesale cotton tote bags.' },
              { title: 'Great Lakes Promo Distributors', link: 'https://greatlakespromo.example', snippet: 'US-based distributor purchasing reusable cotton tote bags.' },
              { title: 'Trade Data Provider', link: dataUrl, snippet: 'Customs shipment data.' },
              { title: 'Social Page', link: socialUrl, snippet: 'Social page.' },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          organic: [
            { title: 'Jaipur Cotton Exports', link: 'https://jaipurcotton.example', snippet: 'Manufacturer and exporter of Indian cotton tote bags.' },
            { title: 'Weak Evidence Trading', link: 'https://weakevidence.example', snippet: 'Mentions tote bags.' },
          ],
        }),
        { status: 200 },
      );
    });

    mockSafeFetchPublicUrl.mockImplementation(async (url: string) => {
      if (url.includes('midwestecobags')) return htmlRes('Midwest Eco Bags Co imports and distributes bulk cotton tote bags.');
      if (url.includes('greatlakespromo')) return htmlRes('Great Lakes Promo Distributors purchases reusable cotton tote bags for wholesale distribution in the United States.');
      if (url.includes('jaipurcotton')) return htmlRes('Jaipur Cotton Exports is a leading manufacturer and exporter.');
      if (url.includes('weakevidence')) return htmlRes('Weak Evidence Trading general page.');
      return htmlRes('Page');
    });

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        results: [
          { index: 0, companyName: 'Midwest Eco Bags Co', officialWebsite: 'https://midwestecobags.example', entityType: 'IMPORTER', buyerSuitability: 'BUYER', confidenceScore: 88, evidence: 'Imports bulk cotton tote bags into Chicago.', publicInfo: ['Chicago'], missingInfo: [], isGenericOrArticlePage: false },
          { index: 1, companyName: 'Jaipur Cotton Exports', officialWebsite: 'https://jaipurcotton.example', entityType: 'MANUFACTURER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 90, evidence: 'Manufacturer and exporter with no buying evidence.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false },
          { index: 2, companyName: 'Great Lakes Promo Distributors', officialWebsite: 'https://greatlakespromo.example', entityType: 'DISTRIBUTOR', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 84, evidence: 'Distributor purchasing reusable cotton tote bags for United States wholesale distribution.', publicInfo: ['USA'], missingInfo: ['Import activity'], isGenericOrArticlePage: false },
          { index: 3, companyName: 'Weak Evidence Trading', officialWebsite: 'https://weakevidence.example', entityType: 'IMPORTER', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 55, evidence: 'Insufficient evidence.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false },
          { index: 4, companyName: 'TradeData', officialWebsite: null, entityType: 'DATA_PROVIDER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 97, evidence: 'Trade data provider.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false },
        ],
      }),
    });

    const res = await runBuyerDiscovery({
      productName: 'Indian Cotton Tote Bags',
      productCategory: 'Textile & Retail',
      targetCountry: 'USA',
      targetCity: 'Chicago',
      buyerType: 'IMPORTER',
      industry: 'Promotional Packaging',
      keywords: ['reusable bags', 'bulk'],
      userId: 'user_1',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(6);
    for (const call of fetchSpy.mock.calls) {
      const body = JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>;
      expect(body.gl).toBe('us');
      expect(body.location).toBeUndefined();
      expect(body.num).toBe(10);
    }

    expect(res.diagnostics.queries).toHaveLength(6);
    expect(res.diagnostics.queries.reduce((sum, item) => sum + item.rawHits, 0)).toBe(14);
    expect(res.diagnostics.final.qualified).toBe(1);
    expect(res.diagnostics.final.potential).toBe(1);
    expect(res.diagnostics.final.excluded).toBe(5);

    const geminiArgs = mockGenerateContent.mock.calls[0]?.[0] as { contents: string };
    expect(geminiArgs.contents).toContain('Product Category: Textile & Retail');

    expect(res.counts.rawSearchResults).toBe(7);
    expect(res.qualifiedBuyers).toHaveLength(1);
    expect(res.potentialBuyers).toHaveLength(1);
    expect(res.buyers.map((b) => b.companyName)).toEqual(['Midwest Eco Bags Co', 'Great Lakes Promo Distributors']);
    expect(res.excludedCandidates).toHaveLength(5);
    expect(res.excludedCandidates.some((e) => e.confidenceScore === 55)).toBe(true);
  });

  it('clears stale search errors when a subsequent query succeeds, but preserves error when all queries fail', async () => {
    // Case 1: An early query fails but later country-wide queries succeed -> completed with null errorMessage
    let callIndex = 0;
    fetchSpy.mockImplementation(async () => {
      const idx = callIndex++;
      if (idx === 0) {
        return new Response(JSON.stringify({ organic: [] }), { status: 200 });
      }
      if (idx === 1) {
        return new Response('Rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          organic: [
            { title: 'Windy City Importers', link: 'https://windycityimporters.example', snippet: 'Imports cotton tote bags into Chicago, USA.' },
          ],
        }),
        { status: 200 },
      );
    });

    mockSafeFetchPublicUrl.mockResolvedValueOnce(htmlRes('Windy City Importers imports cotton tote bags for the United States market.'));
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        results: [
          { index: 0, companyName: 'Windy City Importers', officialWebsite: 'https://windycityimporters.example', entityType: 'IMPORTER', buyerSuitability: 'BUYER', confidenceScore: 87, evidence: 'Imports cotton tote bags.', publicInfo: [], missingInfo: [], isGenericOrArticlePage: false },
        ],
      }),
    });

    const recovered = await runBuyerDiscovery({
      productName: 'Indian Cotton Tote Bags',
      targetCountry: 'USA',
      targetCity: 'Chicago',
      userId: 'user_1',
    });
    expect(recovered.buyers[0]?.city).toBeNull();
    const provenance = recovered.buyers[0]?.rawExtractedData as { evidenceProvenance?: Record<string, unknown> } | undefined;
    expect(provenance?.evidenceProvenance?.cityMatchRationale).toContain('company city was left unset');
    expect(recovered.search.status).toBe('COMPLETED');
    expect(recovered.errorMessage).toBeNull();
    expect(recovered.search.errorMessage).toBeNull();
    expect(recovered.buyers).toHaveLength(1);

    // Case 2: Every query fails (primary + fallback) -> FAILED with preserved errorMessage
    fetchSpy.mockResolvedValue(new Response('Serper down', { status: 503 }));
    mockSafeFetchPublicUrl.mockResolvedValue(new Response('Fallback down', { status: 503 }));

    const failed = await runBuyerDiscovery({
      productName: 'Indian Cotton Tote Bags',
      targetCountry: 'USA',
      targetCity: 'Chicago',
      userId: 'user_1',
    });
    expect(failed.search.status).toBe('FAILED');
    expect(failed.errorMessage).toContain('Serper API error: HTTP 503');
    expect(failed.buyers).toHaveLength(0);
  });
  it('records a buyer city only when source text confirms the company location', () => {
    expect(hasExplicitCompanyCityEvidence('Headquarters are based in Chicago, Illinois.', 'Chicago')).toBe(true);
    expect(hasExplicitCompanyCityEvidence('Registered office in Chicago, IL 60601.', 'Chicago')).toBe(true);
    expect(hasExplicitCompanyCityEvidence('123 North State Street Chicago IL 60601', 'Chicago')).toBe(true);
    expect(hasExplicitCompanyCityEvidence('Imports cotton tote bags into Chicago, USA.', 'Chicago')).toBe(false);
    expect(hasExplicitCompanyCityEvidence('Based in New York, importing into the United States.', 'Chicago')).toBe(false);
  });

  it('requires source-backed import, product and destination evidence for an importer', () => {
    expect(hasExplicitImportActivityEvidence('Fischer Import GmbH imports cotton tote bags into Germany.', 'cotton tote bags', 'United States')).toBe(false);
    expect(hasExplicitImportActivityEvidence('Fischer Import GmbH, based in Germany, wholesale supplier of cotton tote bags.', 'cotton tote bags', 'United States')).toBe(false);
    expect(hasExplicitImportActivityEvidence('US Importers directory lists cotton tote bags and suppliers.', 'cotton tote bags', 'United States')).toBe(false);
    expect(hasExplicitImportActivityEvidence('Windy City Importers imports cotton tote bags into Chicago, USA.', 'cotton tote bags', 'United States')).toBe(true);
    expect(hasExplicitImportActivityEvidence('A company imports cotton tote bags into Germany. A separate US office serves local customers.', 'cotton tote bags', 'United States')).toBe(false);
    expect(hasExplicitImportActivityEvidence('A US-based company imports cotton tote bags from India.', 'cotton tote bags', 'United States')).toBe(true);
    expect(hasExplicitImportActivityEvidence('A US importer imports reusable shopping bags for US distribution.', 'Indian Cotton Tote Bags', 'United States')).toBe(true);
    expect(hasExplicitImportActivityEvidence('A US importer buys canvas tote bags for resale in the United States.', 'Indian Cotton Tote Bags', 'United States')).toBe(false);
    expect(hasExplicitImportActivityEvidence('Windy City Importers imports cotton tote bags into Chicago.', 'cotton tote bags', 'United States')).toBe(false);
    expect(findPrimaryCountryMismatch('Fischer Import GmbH is headquartered in Germany and imports cotton tote bags.', 'United States')).toBe('Germany');
    expect(findPrimaryCountryMismatch('A US importer buys from Germany and ships to Chicago.', 'United States')).toBeNull();
  });

  it('keeps a wholesaler with retrieved product-specific purchasing evidence as a prospect, not a verified importer', () => {
    const candidate = {
      companyName: 'Chicago Bag Wholesale',
      officialWebsite: 'https://chicagobagwholesale.example',
      entityType: 'WHOLESALER' as const,
      buyerSuitability: 'POTENTIAL_BUYER' as const,
      confidenceScore: 78,
      evidence: 'Purchases cotton tote bags for wholesale distribution.',
      publicInfo: [],
      missingInfo: ['Import records'],
      sourceUrl: 'https://chicagobagwholesale.example',
      isGenericOrArticlePage: false,
    };
    const decision = evaluateBuyerQualification(candidate, 60, 'IMPORTER', 'cotton tote bags', 'Chicago Bag Wholesale in Chicago, United States purchases cotton tote bags from suppliers.', 'United States', 'Chicago');
    expect(decision.qualified).toBe(true);
    expect(decision.statusCategory).toBe('POTENTIAL_BUYER_REVIEW');
    expect(decision.mappedBuyerType).toBe('WHOLESALER');
  });
});
