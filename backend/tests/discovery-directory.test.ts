import { describe, expect, it } from 'vitest';
import {
  isBuyerDirectoryCategoryUrl,
  parseBuyerDirectoryListingHtml,
} from '../src/services/discovery.service.js';
import { isKnownSupplierHost } from '../src/services/discovery-classifier.service.js';

describe('B2B directory buyer lead extraction', () => {
  const directoryUrl = 'https://www.exporthub.com/importers/cotton-shopping-bag/';

  it('recognizes product-specific buyer/importer directory category pages', () => {
    expect(isBuyerDirectoryCategoryUrl(directoryUrl)).toBe(true);
    expect(isBuyerDirectoryCategoryUrl('https://company.example/about')).toBe(false);
    expect(isBuyerDirectoryCategoryUrl('https://www.exporthub.com/suppliers/cotton-bags/')).toBe(false);
  });

  it('extracts only named, product-relevant buying leads with explicit official-site links', () => {
    const html = \`
      <html><body>
        <article class="buyer-listing-card">
          <h3>Lakeview Promotional Imports LLC</h3>
          <p>Chicago importer seeking cotton tote bags and reusable cotton shopping bags for corporate merchandise.</p>
          <a href="/buyer/lakeview-imports">Buyer profile</a>
          <a href="https://lakeviewimports.example/about" title="Company website">Website</a>
        </article>
        <article class="buyer-listing-card">
          <h3>Westside Tote Factory</h3>
          <p>Manufacturer and exporter of cotton tote bags. We sell wholesale products.</p>
          <a href="https://westsidetotefactory.example">Website</a>
        </article>
        <article class="buyer-listing-card">
          <h3>Unknown Buyer</h3>
          <p>Importer looking for ceramic bowls. Not related to cotton bags.</p>
          <a href="https://unknownbuyer.example">Website</a>
        </article>
        <article class="buyer-listing-card">
          <h3>Unlinked Importer</h3>
          <p>Importer seeking cotton tote bags.</p>
          <a href="/buyer/unlinked">Buyer profile</a>
        </article>
      </body></html>
    \`;

    const leads = parseBuyerDirectoryListingHtml(
      html,
      directoryUrl,
      'Cotton Shopping Bag Importers',
      'Indian Cotton Tote Bags',
    );

    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      title: 'Lakeview Promotional Imports LLC',
      url: 'https://lakeviewimports.example/about',
      directorySourceUrl: directoryUrl,
    });
    expect(leads[0].snippet).toContain('importer seeking cotton tote bags');
  });

  it('does not treat known product-side suppliers as buyer leads', () => {
    expect(isKnownSupplierHost('https://pamusan.com/pages/wholesale-tote-bags-supplier')).toBe(true);
    expect(isKnownSupplierHost('https://shop.totebagfactory.com/products/tote-case')).toBe(true);
    expect(isKnownSupplierHost('https://lakeviewimports.example')).toBe(false);
  });
});
