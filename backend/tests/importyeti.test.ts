import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IMPORTYETI_US_IMPORT_COMPANIES_ENDPOINT,
  searchImportYetiUsImporters,
} from '../src/services/importyeti.service.js';

describe('ImportYeti licensed US importer adapter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('queries the documented PowerQuery endpoint with one bounded page and returns only evidenced city matches', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      requestCost: 1,
      creditsRemaining: 99,
      data: {
        totalCompanies: 2,
        data: [
          {
            key: 'Chicago Cotton Goods LLC',
            doc_count: 14,
            total_shipments: 76,
            company_country_code: 'US',
            company_country: 'United States',
            company_link: '/company/chicago-cotton-goods',
            company_address: [{ key: '123 West Lake Street Chicago IL 60601 United States', doc_count: 14 }],
            company_website: [{ key: 'chicagocottongoods.example', doc_count: 14 }],
            product_descriptions: ['Cotton reusable tote bags'],
          },
          {
            key: 'Chicago Generic Bag Trading LLC',
            doc_count: 5,
            total_shipments: 12,
            company_country_code: 'US',
            company_link: '/company/chicago-generic-bag-trading',
            company_address: [{ key: '5 North State Street Chicago IL United States', doc_count: 5 }],
            product_descriptions: [],
          },
          {
            key: 'New York Bag Trading Inc',
            doc_count: 8,
            total_shipments: 35,
            company_country_code: 'US',
            company_country: 'United States',
            company_link: '/company/new-york-bag-trading',
            company_address: [{ key: '10 Manhattan Ave New York NY United States', doc_count: 8 }],
            product_descriptions: ['Cotton canvas shopping bags'],
          },
        ],
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    const result = await searchImportYetiUsImporters({
      enabled: true,
      apiKey: 'unit-test-only-not-a-real-key',
      productName: 'Indian Cotton Tote Bags',
      targetCity: 'Chicago',
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchImpl.mock.calls[0]!;
    const requestUrl = new URL(calledUrl.toString());
    expect(requestUrl.origin + requestUrl.pathname).toBe(IMPORTYETI_US_IMPORT_COMPANIES_ENDPOINT);
    expect(requestUrl.searchParams.get('page_size')).toBe('10');
    expect(requestUrl.searchParams.get('product_description')).toContain('cotton AND');
    expect(requestUrl.searchParams.get('start_date')).toBe('01/01/2024');
    expect((init?.headers as Record<string, string>).IYApiKey).toBe('unit-test-only-not-a-real-key');

    expect(result.queried).toBe(true);
    expect(result.requestCost).toBe(1);
    expect(result.rawRows).toBe(3);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      companyName: 'Chicago Cotton Goods LLC',
      companyProfileUrl: 'https://www.importyeti.com/company/chicago-cotton-goods',
      companyAddress: '123 West Lake Street Chicago IL 60601 United States',
      matchingShipmentDocuments: 14,
    });
    expect(result.rejectedCity).toBe(1);
    expect(result.rejectedNoShipmentEvidence).toBe(1);
  });

  it('does not call the provider when disabled or when the credential is missing', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const disabled = await searchImportYetiUsImporters({
      enabled: false,
      apiKey: 'unit-test-only-not-a-real-key',
      productName: 'Indian Cotton Tote Bags',
      targetCity: 'Chicago',
      fetchImpl,
    });
    const missingKey = await searchImportYetiUsImporters({
      enabled: true,
      apiKey: '',
      productName: 'Indian Cotton Tote Bags',
      targetCity: 'Chicago',
      fetchImpl,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(disabled.errorCode).toBe('DISABLED');
    expect(missingKey.errorCode).toBe('MISSING_API_KEY');
  });

  it('handles authentication and credit errors without echoing provider response bodies', async () => {
    const unauthorized = await searchImportYetiUsImporters({
      enabled: true,
      apiKey: 'unit-test-only-not-a-real-key',
      productName: 'Indian Cotton Tote Bags',
      targetCity: 'Chicago',
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(new Response('private provider response', { status: 401 })),
    });
    const forbidden = await searchImportYetiUsImporters({
      enabled: true,
      apiKey: 'unit-test-only-not-a-real-key',
      productName: 'Indian Cotton Tote Bags',
      targetCity: 'Chicago',
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(new Response('private provider response', { status: 403 })),
    });

    expect(unauthorized.errorCode).toBe('AUTHENTICATION_FAILED');
    expect(forbidden.errorCode).toBe('CREDITS_EXHAUSTED_OR_FORBIDDEN');
    expect(unauthorized.error).not.toContain('private provider response');
    expect(forbidden.error).not.toContain('private provider response');
  });
});
