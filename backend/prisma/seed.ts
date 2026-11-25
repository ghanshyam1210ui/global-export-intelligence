import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding Global Export Intelligence (GEI) database...');

  // 1. Ensure initial admin user exists (password must be explicitly provisioned)
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@gei-platform.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminPassword || adminPassword.length < 12) {
    throw new Error('Set SEED_ADMIN_PASSWORD to a strong value (at least 12 characters) before seeding an administrator.');
  }
  let adminUser = await prisma.user.findUnique({ where: { email: adminEmail } });

  if (!adminUser) {
    const passwordHash = await bcrypt.hash(adminPassword, 10);
    adminUser = await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash,
        fullName: 'GEI Platform Administrator',
        companyName: 'Global Export Intelligence',
        role: 'ADMIN',
      },
    });
    console.log(`Created initial admin user: ${adminEmail}`);
  }

  // 2. Seed IntegrationConfig registry (idempotent)
  const integrations = [
    { providerKey: 'postgresql', displayName: 'PostgreSQL 16 Database', category: 'Infrastructure' },
    { providerKey: 'redis', displayName: 'Redis & BullMQ Queue', category: 'Infrastructure' },
    { providerKey: 'gemini_ai', displayName: 'Google Gemini AI', category: 'AI Intelligence' },
    { providerKey: 'gmail_oauth', displayName: 'Gmail API (OAuth 2.0)', category: 'Email Outreach' },
    { providerKey: 'web_discovery', displayName: 'Web & Public Directory Discovery', category: 'Buyer Discovery' },
    { providerKey: 'serper_search', displayName: 'Serper Search API', category: 'Buyer Discovery' },
    { providerKey: 'supabase_storage', displayName: 'Supabase Storage (Reports)', category: 'Storage' },
  ];

  for (const item of integrations) {
    await prisma.integrationConfig.upsert({
      where: { providerKey: item.providerKey },
      update: { displayName: item.displayName, category: item.category },
      create: {
        providerKey: item.providerKey,
        displayName: item.displayName,
        category: item.category,
        isConfigured: item.providerKey === 'postgresql' || item.providerKey === 'web_discovery',
        isConnected: item.providerKey === 'postgresql',
      },
    });
  }

  // 3. Seed default outreach email templates (idempotent)
  const templateCount = await prisma.emailTemplate.count();
  if (templateCount === 0) {
    await prisma.emailTemplate.createMany({
      data: [
        {
          userId: null,
          isSystem: true,
          name: 'Initial Export Partnership Introduction',
          category: 'First Outreach',
          subject: 'Export Supply Partnership Inquiry — {{productName}} from India',
          bodyHtml: `<p>Dear {{contactPerson}},</p>
<p>I hope this message finds you well. We noticed {{companyName}}'s active presence in {{country}} within the {{industry}} sector.</p>
<p>We are an Indian exporter specializing in <strong>{{productName}}</strong> with export-grade quality compliance and reliable container logistics.</p>
<p>Would you be open to reviewing our product catalog and FOB/CIF pricing sheet for {{country}}?</p>
<p>Best regards,<br/>{{senderName}}<br/>{{senderCompany}}</p>`,
          variables: ['contactPerson', 'companyName', 'country', 'industry', 'productName', 'senderName', 'senderCompany'],
        },
        {
          userId: null,
          isSystem: true,
          name: 'Follow-up Catalog & Sample Offer',
          category: 'Follow-up',
          subject: 'Follow-up: Product Specifications & Sample Availability for {{companyName}}',
          bodyHtml: `<p>Dear {{contactPerson}},</p>
<p>Following up on my previous note regarding {{productName}} supply for {{companyName}}.</p>
<p>We can arrange commercial samples and share HS-code documentation, certifications, and lead times tailored to {{country}} import requirements.</p>
<p>Please let me know a convenient time for a brief call.</p>
<p>Best regards,<br/>{{senderName}}<br/>{{senderCompany}}</p>`,
          variables: ['contactPerson', 'companyName', 'country', 'productName', 'senderName', 'senderCompany'],
        },
      ],
    });
  }

  // 4. Seed sourced Market Intelligence reference baselines (idempotent)
  const marketCount = await prisma.marketOpportunity.count();
  if (marketCount === 0) {
    await prisma.marketOpportunity.createMany({
      data: [
        {
          country: 'United States',
          countryCode: 'US',
          productName: 'Organic Spices & Turmeric',
          productCategory: 'Agri & Food Products',
          industry: 'Food & Beverage',
          opportunityScore: 89,
          demandIndicator: 'High Sustained Import Demand',
          importTrendPercent: 8.4,
          marketSizeUsdM: 1420,
          tariffNotes: 'MFN rates vary by HS 0910; FDA prior notice & FSMA compliance required.',
          competitorInsights: 'India leads global turmeric and spice oleoresin supply; Vietnam & Indonesia compete in black pepper.',
          dataSource: 'USDA FAS / UN Comtrade HS 0910 Reference',
          sourceUrl: 'https://comtradeplus.un.org/',
          dataDate: '2025-Q4',
        },
        {
          country: 'Germany',
          countryCode: 'DE',
          productName: 'Precision Engineering & Auto Components',
          productCategory: 'Engineering Goods',
          industry: 'Automotive & Industrial',
          opportunityScore: 86,
          demandIndicator: 'Strong OEM & Tier-2 Sourcing',
          importTrendPercent: 6.2,
          marketSizeUsdM: 3850,
          tariffNotes: 'EU Common External Tariff (2.7%–4.5% for HS 8708); ISO/IATF 16949 certification critical.',
          competitorInsights: 'Eastern Europe and China compete on volume; India has strong cost-quality advantage in machined castings.',
          dataSource: 'Eurostat / India EEPC Export Reference',
          sourceUrl: 'https://ec.europa.eu/eurostat',
          dataDate: '2025-Q4',
        },
        {
          country: 'United Arab Emirates',
          countryCode: 'AE',
          productName: 'Basmati Rice & Processed Foods',
          productCategory: 'Agri & Food Products',
          industry: 'Food & Beverage',
          opportunityScore: 91,
          demandIndicator: 'Very High Re-export & Domestic Hub',
          importTrendPercent: 11.5,
          marketSizeUsdM: 980,
          tariffNotes: 'India-UAE CEPA preferential tariff reductions apply with Certificate of Origin.',
          competitorInsights: 'Pakistan competes in Basmati; India-UAE CEPA gives Indian exporters duty advantages.',
          dataSource: 'UAE Federal Competitiveness & Statistics / India-UAE CEPA',
          sourceUrl: 'https://commerce.gov.in/',
          dataDate: '2025-Q4',
        },
        {
          country: 'United Kingdom',
          countryCode: 'GB',
          productName: 'Home Textiles & Cotton Apparel',
          productCategory: 'Textiles & Apparel',
          industry: 'Textiles',
          opportunityScore: 82,
          demandIndicator: 'Steady Retail & Hospitality Demand',
          importTrendPercent: 4.9,
          marketSizeUsdM: 2150,
          tariffNotes: 'UK Developing Countries Trading Scheme (DCTS); OEKO-TEX / GOTS certifications preferred.',
          competitorInsights: 'Bangladesh and Turkey compete on apparel; India excels in home textiles and organic cotton.',
          dataSource: 'UK ONS Trade / TEXPROCIL Reference',
          sourceUrl: 'https://www.ons.gov.uk/',
          dataDate: '2025-Q4',
        },
      ],
    });
  }

  // 5. Seed sample reference discovery search & buyer records (idempotent)
  let sampleSearch = await prisma.discoverySearch.findFirst({
    where: { provider: 'seed_baseline', userId: adminUser.id },
  });
  if (!sampleSearch) {
    sampleSearch = await prisma.discoverySearch.create({
      data: {
        userId: adminUser.id,
        productName: 'Organic Turmeric & Spices',
        productCategory: 'Agri & Food Products',
        targetCountry: 'United States',
        buyerType: 'IMPORTER',
        industry: 'Food & Beverage',
        keywords: ['spices', 'turmeric', 'wholesale'],
        provider: 'seed_baseline',
        status: 'COMPLETED',
        resultsCount: 2,
        duplicatesCount: 0,
        durationMs: 420,
      },
    });
  }
  const sampleSearchId = sampleSearch.id;

  const seedBuyers: Array<{
    companyName: string;
    normalizedName: string;
    website: string;
    normalizedDomain: string;
    country: string;
    city: string;
    industry: string;
    buyerType: 'WHOLESALER' | 'IMPORTER';
    productsHandled: string[];
    sourceUrl: string;
    sourceProvider: string;
    verificationStatus: 'PENDING';
    createdById: string;
    searchId?: string | null;
    tags?: string[];
    isFavorite?: boolean;
    followUpStatus?: 'NONE' | 'NEEDED' | 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED';
    followUpDate?: Date | null;
    segment?: string | null;
    aiScore?: number | null;
    aiCategory?: string | null;
  }> = [
    {
      companyName: 'Frontier Co-op (Sample Reference)',
      normalizedName: 'frontier co op sample reference',
      website: 'https://www.frontiercoop.com',
      normalizedDomain: 'frontiercoop.com',
      country: 'United States',
      city: 'Norway, IA',
      industry: 'Food & Beverage',
      buyerType: 'WHOLESALER',
      productsHandled: ['Organic Spices', 'Turmeric', 'Botanicals'],
      sourceUrl: 'https://www.frontiercoop.com',
      sourceProvider: 'seed_baseline',
      verificationStatus: 'PENDING',
      createdById: adminUser.id,
      searchId: sampleSearchId,
      tags: ['sample-reference', 'spices'],
    },
    {
      companyName: 'Al Islami Foods (Sample Reference)',
      normalizedName: 'al islami foods sample reference',
      website: 'https://www.alislamifoods.com',
      normalizedDomain: 'alislamifoods.com',
      country: 'United Arab Emirates',
      city: 'Dubai',
      industry: 'Food & Beverage',
      buyerType: 'IMPORTER',
      productsHandled: ['Processed Foods', 'Basmati Rice'],
      sourceUrl: 'https://www.alislamifoods.com',
      sourceProvider: 'seed_baseline',
      verificationStatus: 'PENDING',
      createdById: adminUser.id,
      tags: ['sample-reference', 'uae'],
    },
  ];

  for (const b of seedBuyers) {
    const {
      createdById,
      searchId,
      tags,
      isFavorite,
      followUpStatus,
      followUpDate,
      segment,
      aiScore,
      aiCategory,
      ...publicBuyer
    } = b;
    const ownerId = createdById ?? adminUser.id;

    await prisma.$transaction(async (tx) => {
      let buyer = await tx.buyer.findFirst({
        where: { normalizedName: publicBuyer.normalizedName },
      });
      if (!buyer) {
        buyer = await tx.buyer.create({ data: publicBuyer });
      }

      await tx.buyerCRM.upsert({
        where: { userId_buyerId: { userId: ownerId, buyerId: buyer.id } },
        update: {},
        create: {
          userId: ownerId,
          buyerId: buyer.id,
          tags: tags ?? [],
          isFavorite: isFavorite ?? false,
          followUpStatus: followUpStatus ?? 'NONE',
          followUpDate: followUpDate ?? null,
          segment: segment ?? null,
          aiScore: aiScore ?? null,
          aiCategory: aiCategory ?? null,
        },
      });

      if (searchId) {
        await tx.discoveryResult.createMany({
          data: [{ searchId, buyerId: buyer.id }],
          skipDuplicates: true,
        });
      }

      const existingActivity = await tx.buyerActivity.findFirst({
        where: {
          buyerId: buyer.id,
          userId: ownerId,
          action: 'SEED_CREATED',
        },
      });
      if (!existingActivity) {
        await tx.buyerActivity.create({
          data: {
            buyerId: buyer.id,
            userId: ownerId,
            action: 'SEED_CREATED',
            description: 'Sample reference record created during initial database seed',
          },
        });
      }
    });
  }

  console.log('Database seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
