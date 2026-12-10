import { describe, expect, it } from 'vitest';
import {
  isBuyerDirectoryCategoryUrl,
  parseBuyerDirectoryListingHtml,
} from '../src/services/discovery.service.js';
import { isBagProduct, isKnownSupplierHost } from '../src/services/discovery-classifier.service.js';

describe('B2B directory RFQ extraction', () => {
  const directoryUrl = 'https://www.exporthub.com/importers/cotton-shopping-bag/';

  it('recognizes product-specific buyer/importer directory category pages', () => {
    expect(isBuyerDirectoryCategoryUrl(directoryUrl)).toBe(true);
    expect(isBuyerDirectoryCategoryUrl('https://company.example/about')).toBe(false);
    expect(isBuyerDirectoryCategoryUrl('https://www.exporthub.com/suppliers/cotton-bags/')).toBe(false);
  });

  it('extracts current RFQs for the requested country and city without inventing a company', () => {
    const html = [
      '<html><body>',
      '<article class="buyer-card"><h3><a href="/rfq_detail.html?id=chicago-1">cotton shopping bag importer</a></h3>',
      '<p>Required Quantity: 5,000 pieces Frequency: One Time</p>',
      '<p>Name: Jordan Address: Chicago, IL Country: USA Email: jo***@mail.example Buying Products: cotton shopping bags</p>',
      '<p>Import To: US</p><p>Posted Date: 24 Nov 2026</p><p>Expire Date: 01 Feb 2027</p></article>',
      '<article class="buyer-card"><h3><a href="/rfq_detail.html?id=la-2">cotton tote bag buyer</a></h3>',
      '<p>Required Quantity: 2,000 pieces Frequency: One Time</p>',
      '<p>Name: Taylor Address: Los Angeles, California, USA Country: USA Buying Products: cotton tote bags</p>',
      '<p>Import To: US</p><p>Posted Date: 25 Nov 2026</p><p>Expire Date: 01 Feb 2027</p></article>',
      '<article class="buyer-card"><h3><a href="/rfq_detail.html?id=de-3">cotton shopping bag importer</a></h3>',
      '<p>Name: Alex Address: Chicago, IL Country: Germany Buying Products: cotton shopping bags</p>',
      '<p>Import To: DE</p><p>Posted Date: 26 Nov 2026</p><p>Expire Date: 01 Feb 2027</p></article>',
      '<article class="buyer-card"><h3><a href="/rfq_detail.html?id=old-4">cotton shopping bag importer</a></h3>',
      '<p>Name: Casey Address: Chicago, IL Country: USA Buying Products: cotton shopping bags</p>',
      '<p>Import To: US</p><p>Posted Date: 01 Jan 2025</p><p>Expire Date: 01 Feb 2025</p></article>',
      '</body></html>',
    ].join('\n');

    const leads = parseBuyerDirectoryListingHtml(
      html,
      directoryUrl,
      'Cotton Shopping Bag Importers',
      'United States',
      'Chicago',
    );

    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      title: 'cotton shopping bag importer',
      buyerName: 'Jordan',
      companyName: null,
      targetCountry: 'United States',
      cityMatch: 'MATCHED',
      postedAt: '2026-11-24',
      expiresAt: '2027-02-01',
      sourceUrl: 'https://www.exporthub.com/rfq_detail.html?id=chicago-1',
    });
    expect(leads[0].requirement).toContain('5,000 pieces');
  });

  it('filters directories by target country and avoids known supplier websites', () => {
    const html = [
      '<article><h3><a href="/rfq_detail.html?id=1">cotton shopping bag importer</a></h3>',
      '<p>Required Quantity: 500 pieces</p><p>Address: Chicago, IL Country: USA</p>',
      '<p>Import To: US</p><p>Posted Date: 24 Nov 2026</p><p>Expire Date: 01 Feb 2027</p></article>',
    ].join('\n');
    expect(parseBuyerDirectoryListingHtml(html, directoryUrl, 'Cotton bag importers', 'Germany')).toHaveLength(0);
    expect(isKnownSupplierHost('https://pamusan.com/pages/wholesale-tote-bags-supplier')).toBe(true);
    expect(isKnownSupplierHost('https://totebagfactory.com/products/tote-case')).toBe(true);
    expect(isBagProduct('Indian Cotton Tote Bags')).toBe(true);
    expect(isBagProduct('Organic Turmeric Powder')).toBe(false);
  });
});
