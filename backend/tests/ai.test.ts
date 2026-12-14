import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockGenerateContent,
  mockBuyerFindFirst,
  mockAIAnalysisCreate,
  mockBuyerCRMUpsert,
  mockBuyerActivityCreate,
  mockIntegrationUpdateMany,
} = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
  mockBuyerFindFirst: vi.fn(),
  mockAIAnalysisCreate: vi.fn(),
  mockBuyerCRMUpsert: vi.fn(),
  mockBuyerActivityCreate: vi.fn(),
  mockIntegrationUpdateMany: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function GoogleGenAIMock() {
    return {
      models: {
        generateContent: mockGenerateContent,
      },
    };
  }),
}));

vi.mock('../src/config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    GEMINI_API_KEY: 'mock-gemini-key-for-unit-tests',
    GEMINI_MODEL: 'gemini-2.5-flash',
  },
  integrationAvailability: {
    gemini: true,
    gmail: false,
    serper: false,
    serpapi: false,
    supabase: false,
  },
}));

vi.mock('../src/config/prisma.js', () => ({
  prisma: {
    buyer: { findFirst: mockBuyerFindFirst },
    buyerCRM: { upsert: mockBuyerCRMUpsert },
    aIAnalysis: { create: mockAIAnalysisCreate },
    buyerActivity: { create: mockBuyerActivityCreate },
    integrationConfig: { updateMany: mockIntegrationUpdateMany },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        aIAnalysis: { create: mockAIAnalysisCreate },
        buyerCRM: { upsert: mockBuyerCRMUpsert },
        buyerActivity: { create: mockBuyerActivityCreate },
      }),
    ),
  },
}));

import { analyzeBuyerWithGemini, analyzeMarketWithGemini, mapGeminiError, testGeminiConnection } from '../src/services/ai.service.js';

describe('Gemini AI Service (Mocked SDK)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('analyzes a buyer across 8 dimensions, computes weighted score, and separates verified vs AI info', async () => {
    mockBuyerFindFirst.mockResolvedValue({
      id: 'buyer_1',
      companyName: 'Nordic Spice Importers GmbH',
      website: 'https://nordicspice.example',
      country: 'Germany',
      city: 'Hamburg',
      industry: 'Food & Beverage',
      businessCategory: 'Spices',
      buyerType: 'IMPORTER',
      productsHandled: ['Turmeric'],
      businessEmail: 'info@nordicspice.example',
      publicPhone: '+49 40 123456',
      contactPerson: null,
      linkedinUrl: null,
      sourceUrl: 'https://nordicspice.example',
      verificationStatus: 'VERIFIED',
      verificationNotes: 'Website reachable',
      rawExtractedData: {},
    });

    const mockPayload = {
      companyRelevance: 90,
      productCompatibility: 88,
      importerSuitability: 85,
      geographicRelevance: 80,
      websiteCredibility: 82,
      contactAvailability: 75,
      evidenceQuality: 78,
      activityIndicators: 70,
      buyerSummary: 'German spice importer matching turmeric supply.',
      businessProfile: 'B2B spice distributor in Hamburg.',
      compatibilityAnalysis: 'Strong product fit for Indian turmeric.',
      buyerCategory: 'Regional Importer',
      potentialBuyingInterest: 'High',
      verificationConfidence: 'High',
      missingInformation: ['Contact person name'],
      recommendedNextAction: 'Send product catalog and COA.',
      verifiedFacts: ['Website reachable (HTTP 200)'],
      publiclyDiscoveredInfo: ['Email: info@nordicspice.example'],
      aiGeneratedAnalysis: ['High compatibility with Indian spice exports'],
      unverifiedInfo: ['Annual import volume unknown'],
    };

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(mockPayload),
      usageMetadata: { totalTokenCount: 412 },
    });

    mockAIAnalysisCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'analysis_1',
      ...data,
    }));

    const result = await analyzeBuyerWithGemini('buyer_1', 'user_1', 'Organic Turmeric');
    expect(result.overallScore).toBe(83);
    expect(result.scoreBand).toBe('High Potential');
    expect(result.verifiedFacts).toContain('Website reachable (HTTP 200)');
    expect(result.aiGeneratedAnalysis.length).toBeGreaterThan(0);
    expect(mockBuyerCRMUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_buyerId: { userId: 'user_1', buyerId: 'buyer_1' } },
        update: { aiScore: 83, aiCategory: 'High Potential' },
        create: { userId: 'user_1', buyerId: 'buyer_1', aiScore: 83, aiCategory: 'High Potential' },
      }),
    );
  });

  it('performs HS-code market research via Gemini AI with AI estimate disclaimer', async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        opportunityScore: 87,
        demandIndicator: 'Strong B2B Import Demand',
        hsCodeAnalysis: 'HS 091030 covers turmeric (curcuma) imports into Germany.',
        targetBuyerSegments: ['Spice Blenders', 'Organic Wholesalers'],
        regulatoryAndTariffConsiderations: ['EU MRL pesticide compliance required'],
        competitorLandscape: 'India is the primary origin for high-curcumin turmeric.',
        aiGeneratedInsights: ['Focus on organic certified EU lots'],
        recommendedEntryStrategy: 'Target Hamburg spice processors directly.',
        verificationNote: 'AI-generated estimate; verify official tariff rates via UN Comtrade / ITC Trade Map.',
      }),
      usageMetadata: { totalTokenCount: 300 },
    });

    const market = await analyzeMarketWithGemini({
      productName: 'Turmeric Powder',
      hsCode: '091030',
      targetCountry: 'Germany',
    });

    expect(market.isAiGeneratedEstimate).toBe(true);
    expect(market.opportunityScore).toBe(87);
    expect(market.hsCodeAnalysis).toContain('091030');
  });

  it('maps invalid key, quota exceeded, model unavailable, network, and timeout errors cleanly', () => {
    expect(mapGeminiError(new Error('API_KEY_INVALID')).code).toBe('GEMINI_INVALID_API_KEY');
    expect(mapGeminiError(new Error('429 RESOURCE_EXHAUSTED quota')).code).toBe('GEMINI_QUOTA_EXCEEDED');
    expect(mapGeminiError(new Error('404 model not found')).code).toBe('GEMINI_MODEL_UNAVAILABLE');
    expect(mapGeminiError(new Error('fetch failed ECONNREFUSED')).code).toBe('GEMINI_NETWORK_ERROR');
    expect(mapGeminiError(new Error('Gemini API request timeout')).code).toBe('GEMINI_TIMEOUT');
  });

  it('tests Gemini connectivity cleanly', async () => {
    mockGenerateContent.mockResolvedValue({ text: 'OK' });
    const status = await testGeminiConnection();
    expect(status.ok).toBe(true);
    expect(status.model).toBe('gemini-2.5-flash');
  });
});
