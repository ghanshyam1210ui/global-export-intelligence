import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockBuyerFindMany,
  mockBuyerUpdate,
  mockBuyerDelete,
} = vi.hoisted(() => ({
  mockBuyerFindMany: vi.fn(),
  mockBuyerUpdate: vi.fn(),
  mockBuyerDelete: vi.fn(),
}));

vi.mock('../src/config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    GEMINI_API_KEY: '',
    GEMINI_MODEL: 'gemini-2.5-flash',
    DISCOVERY_MIN_CONFIDENCE_SCORE: 60,
  },
  integrationAvailability: {
    gemini: false,
    gmail: false,
    serper: false,
    serpapi: false,
    supabase: false,
  },
}));

vi.mock('../src/config/prisma.js', () => ({
  prisma: {
    buyer: {
      findMany: mockBuyerFindMany,
      update: mockBuyerUpdate,
      delete: mockBuyerDelete,
    },
  },
}));

import { auditExistingDiscoveryRecords } from '../src/services/discovery-audit.service.js';
import { evaluateBuyerQualification } from '../src/services/discovery-classifier.service.js';
import { parseQueryLimit } from '../src/routes/discovery.routes.js';

describe('Discovery Audit & Qualification Thresholds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('flags existing false-positive records in read-only mode without modifying DB or exposing private CRM', async () => {
    mockBuyerFindMany.mockResolvedValue([
      { id: 'b1', companyName: 'Directory Listing', website: 'https://dir.example/x', sourceUrl: 'https://dir.example/x', sourceProvider: 'serper', verificationStatus: 'PENDING', buyerType: 'IMPORTER', country: 'USA', createdAt: new Date(), rawExtractedData: { snippet: 'B2B marketplace suppliers directory' } },
      { id: 'b2', companyName: 'Trade Data', website: 'https://data.example/x', sourceUrl: 'https://data.example/x', sourceProvider: 'serper', verificationStatus: 'PENDING', buyerType: 'IMPORTER', country: 'USA', createdAt: new Date(), rawExtractedData: { snippet: 'Import shipment data' } },
      { id: 'b3', companyName: 'ABC Exporter', website: 'https://abc.example', sourceUrl: 'https://abc.example', sourceProvider: 'serper', verificationStatus: 'PENDING', buyerType: 'IMPORTER', country: 'USA', createdAt: new Date(), rawExtractedData: { snippet: 'Leading manufacturer and exporter' } },
      { id: 'b4', companyName: 'US Spice Importers', website: 'https://usspice.example', sourceUrl: 'https://usspice.example', sourceProvider: 'serper', verificationStatus: 'PENDING', buyerType: 'IMPORTER', country: 'USA', createdAt: new Date(), rawExtractedData: { snippet: 'Wholesale importer of spices' } },
    ]);

    const audit = await auditExistingDiscoveryRecords({ sourceProvider: 'serper' });
    expect(audit.readOnly).toBe(true);
    expect(audit.totalInspected).toBe(4);
    expect(audit.flaggedCount).toBe(3);
    expect(audit.byCategory.DIRECTORY).toBe(1);
    expect(audit.byCategory.DATA_PROVIDER).toBe(1);
    expect(audit.byCategory.SUPPLIER_OR_MANUFACTURER).toBe(1);
    expect(audit.byCategory.LIKELY_VALID).toBe(1);
    expect(mockBuyerUpdate).not.toHaveBeenCalled();
    expect(mockBuyerDelete).not.toHaveBeenCalled();
    expect(mockBuyerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.not.objectContaining({ crmProfiles: true, notes: true, activities: true }),
      }),
    );
  });

  it('rejects directory, data provider, supplier without buying evidence, unknown identity, and low confidence', () => {
    expect(evaluateBuyerQualification({ companyName: 'Dir', officialWebsite: null, entityType: 'DIRECTORY', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 95, evidence: 'Dir', publicInfo: [], missingInfo: [], sourceUrl: 'https://dir.example/x', isGenericOrArticlePage: false }, 60).qualified).toBe(false);
    expect(evaluateBuyerQualification({ companyName: 'Data', officialWebsite: null, entityType: 'DATA_PROVIDER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 95, evidence: 'Data', publicInfo: [], missingInfo: [], sourceUrl: 'https://data.example/x', isGenericOrArticlePage: false }, 60).qualified).toBe(false);
    expect(evaluateBuyerQualification({ companyName: 'Mfr', officialWebsite: 'https://mfr.example', entityType: 'MANUFACTURER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 90, evidence: 'Mfr', publicInfo: [], missingInfo: [], sourceUrl: 'https://mfr.example', isGenericOrArticlePage: false }, 60).qualified).toBe(false);
    expect(evaluateBuyerQualification({ companyName: null, officialWebsite: null, entityType: 'UNKNOWN', buyerSuitability: 'UNKNOWN', confidenceScore: 20, evidence: 'Unknown', publicInfo: [], missingInfo: [], sourceUrl: 'https://x.example', isGenericOrArticlePage: false }, 60).qualified).toBe(false);
    expect(evaluateBuyerQualification({ companyName: 'Co', officialWebsite: 'https://co.example', entityType: 'DISTRIBUTOR', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 45, evidence: 'Weak', publicInfo: [], missingInfo: [], sourceUrl: 'https://co.example', isGenericOrArticlePage: false }, 60).qualified).toBe(false);
    expect(evaluateBuyerQualification({ companyName: 'Distributor Co', officialWebsite: 'https://dist.example', entityType: 'DISTRIBUTOR', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 75, evidence: 'Purchases bulk spices in the United States', publicInfo: [], missingInfo: [], sourceUrl: 'https://dist.example', isGenericOrArticlePage: false }, 60, 'DISTRIBUTOR', 'bulk spices', 'Distributor Co purchases bulk spices in the United States.', 'United States').qualified).toBe(true);

    const retailerWithoutImports = evaluateBuyerQualification(
      { companyName: 'Retail Chain', officialWebsite: 'https://retail.example', entityType: 'RETAILER', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 90, evidence: 'Stocks and sells cotton tote bags', publicInfo: [], missingInfo: [], sourceUrl: 'https://retail.example', isGenericOrArticlePage: false },
      60,
      'IMPORTER',
      'Cotton Tote Bags',
      'Retail chain stocks and sells cotton tote bags.',
    );
    expect(retailerWithoutImports.qualified).toBe(false);

    const importerWithSourceEvidence = evaluateBuyerQualification(
      { companyName: 'Cotton Import House', officialWebsite: 'https://importer.example', entityType: 'IMPORTER', buyerSuitability: 'BUYER', confidenceScore: 90, evidence: 'Imports cotton tote bags from India', publicInfo: [], missingInfo: [], sourceUrl: 'https://importer.example', isGenericOrArticlePage: false },
      60,
      'IMPORTER',
      'Cotton Tote Bags',
      'Cotton Import House imports cotton tote bags into the United States from India.',
      'United States',
    );
    expect(importerWithSourceEvidence.qualified).toBe(true);
  });

  it('handles OTHER entity type qualification and validates query limit parameters safely', () => {
    const qualifiedOther = evaluateBuyerQualification(
      { companyName: 'Global Trade House', officialWebsite: 'https://gth.example', entityType: 'OTHER', buyerSuitability: 'BUYER', confidenceScore: 80, evidence: 'Active international buyer', publicInfo: [], missingInfo: [], sourceUrl: 'https://gth.example', isGenericOrArticlePage: false },
      60,
      'TRADING_COMPANY',
    );
    expect(qualifiedOther.qualified).toBe(true);
    expect(qualifiedOther.mappedBuyerType).toBe('TRADING_COMPANY');

    const excludedOther = evaluateBuyerQualification(
      { companyName: 'Some Org', officialWebsite: 'https://org.example', entityType: 'OTHER', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 80, evidence: 'Not a buyer', publicInfo: [], missingInfo: [], sourceUrl: 'https://org.example', isGenericOrArticlePage: false },
      60,
      'TRADING_COMPANY',
    );
    expect(excludedOther.qualified).toBe(false);

    expect(parseQueryLimit(undefined, 50, 100)).toBe(50);
    expect(parseQueryLimit('', 100, 200)).toBe(100);
    expect(parseQueryLimit('25', 50, 100)).toBe(25);
    expect(() => parseQueryLimit('abc', 50, 100)).toThrow();
    expect(() => parseQueryLimit('1.5', 50, 100)).toThrow();
    expect(() => parseQueryLimit('0', 50, 100)).toThrow();
    expect(() => parseQueryLimit('-5', 100, 200)).toThrow();
    expect(() => parseQueryLimit('999', 100, 200)).toThrow();
  });
});
