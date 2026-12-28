import { randomUUID } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import { stringify } from 'csv-stringify/sync';
import type { Prisma, ReportFormat, ReportType } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';

export interface GenerateReportInput {
  userId: string;
  title?: string;
  reportType: ReportType;
  format: ReportFormat;
  country?: string;
  productName?: string;
  searchParameters?: Record<string, unknown>;
}

function ensureReportsDir(): string {
  const dir = path.resolve(process.cwd(), env.REPORTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function fetchReportDataset(input: GenerateReportInput) {
  switch (input.reportType) {
    case 'VERIFIED_BUYERS': {
      const rows = await prisma.buyer.findMany({
        where: {
          verificationStatus: 'VERIFIED',
          crmProfiles: { some: { userId: input.userId } },
          ...(input.country ? { country: { contains: input.country, mode: 'insensitive' } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
        include: { crmProfiles: { where: { userId: input.userId }, take: 1 } },
      });
      return {
        columns: ['Company Name', 'Country', 'City', 'Buyer Type', 'Email', 'Phone', 'Website', 'AI Score', 'Verification', 'Source URL'],
        rows: rows.map((b) => [
          b.companyName,
          b.country,
          b.city ?? '',
          b.buyerType,
          b.businessEmail ?? '',
          b.publicPhone ?? '',
          b.website ?? '',
          b.crmProfiles[0]?.aiScore ?? 'N/A',
          b.verificationStatus,
          b.sourceUrl ?? '',
        ]),
        summary: `Verified Buyers Report containing ${rows.length} verified international buyer records.`,
      };
    }

    case 'COUNTRY_WISE':
    case 'PRODUCT_WISE':
    case 'BUYER_DISCOVERY':
    case 'AI_INTELLIGENCE': {
      const rows = await prisma.buyer.findMany({
        where: {
          crmProfiles: { some: { userId: input.userId } },
          ...(input.country ? { country: { contains: input.country, mode: 'insensitive' } } : {}),
          ...(input.productName ? { productsHandled: { has: input.productName } } : {}),
          ...(input.reportType === 'AI_INTELLIGENCE' ? { aiAnalyses: { some: { userId: input.userId } } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
        include: {
          crmProfiles: { where: { userId: input.userId }, take: 1 },
          aiAnalyses: { where: { userId: input.userId }, orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      return {
        columns: ['Company Name', 'Country', 'Industry', 'Buyer Type', 'Email', 'Website', 'AI Score', 'AI Category', 'Verification', 'Source URL'],
        rows: rows.map((b) => [
          b.companyName,
          b.country,
          b.industry ?? '',
          b.buyerType,
          b.businessEmail ?? '',
          b.website ?? '',
          b.aiAnalyses[0]?.overallScore ?? 'N/A',
          b.aiAnalyses[0]?.scoreBand ?? '',
          b.verificationStatus,
          b.sourceUrl ?? '',
        ]),
        summary: `${input.reportType.replace(/_/g, ' ')} Report with ${rows.length} buyer records from PostgreSQL.`,
      };
    }

    case 'MARKET_INTELLIGENCE': {
      const rows = await prisma.marketOpportunity.findMany({
        where: input.country ? { country: { contains: input.country, mode: 'insensitive' } } : undefined,
        orderBy: { opportunityScore: 'desc' },
      });
      return {
        columns: ['Country', 'Product', 'Category', 'Opportunity Score', 'Demand', 'Import Trend %', 'Market Size ($M)', 'Data Source', 'Data Date'],
        rows: rows.map((m) => [
          m.country,
          m.productName,
          m.productCategory,
          m.opportunityScore,
          m.demandIndicator,
          m.importTrendPercent ?? '',
          m.marketSizeUsdM ?? '',
          m.dataSource,
          m.dataDate,
        ]),
        summary: `Market Intelligence Report covering ${rows.length} sourced country-product export opportunities.`,
      };
    }

    case 'AUTOMATION_EXECUTION': {
      const runs = await prisma.automationRun.findMany({
        where: { automation: { userId: input.userId } },
        include: { automation: { select: { name: true, productName: true, targetCountry: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return {
        columns: ['Automation', 'Product', 'Country', 'Status', 'Step', 'Discovered', 'Duplicates Skipped', 'Qualified', 'Started At', 'Completed At'],
        rows: runs.map((r) => [
          r.automation.name,
          r.automation.productName,
          r.automation.targetCountry,
          r.status,
          `${r.currentStep}/${r.totalSteps} (${r.stepLabel})`,
          r.discoveredCount,
          r.duplicatesSkipped,
          r.qualifiedCount,
          r.startedAt?.toISOString() ?? '',
          r.completedAt?.toISOString() ?? '',
        ]),
        summary: `Automation Execution Report covering ${runs.length} workflow runs.`,
      };
    }

    case 'EMAIL_CAMPAIGN': {
      const campaigns = await prisma.emailCampaign.findMany({
        where: { userId: input.userId },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return {
        columns: ['Campaign Name', 'Subject', 'Status', 'Targets', 'Sent', 'Failed', 'Skipped', 'Approved At', 'Completed At'],
        rows: campaigns.map((c) => [
          c.name,
          c.subject,
          c.status,
          c.totalTargets,
          c.sentCount,
          c.failedCount,
          c.skippedCount,
          c.approvedAt?.toISOString() ?? '',
          c.completedAt?.toISOString() ?? '',
        ]),
        summary: `Email Campaign Report covering ${campaigns.length} outreach campaigns.`,
      };
    }
  }
}

async function writePdfFile(
  filePath: string,
  title: string,
  summary: string,
  columns: string[],
  rows: Array<Array<string | number>>,
  searchParams?: Record<string, unknown>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    doc.fontSize(18).fillColor('#0f172a').text('GLOBAL EXPORT INTELLIGENCE (GEI)', { align: 'left' });
    doc.fontSize(14).fillColor('#1e40af').text(title);
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor('#475569').text(`Generated: ${new Date().toISOString()}`);
    if (searchParams && Object.keys(searchParams).length > 0) {
      doc.text(`Parameters: ${JSON.stringify(searchParams)}`);
    }
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor('#1e293b').text(summary);
    doc.moveDown(0.8);

    // Table header
    doc.fontSize(8).fillColor('#0f172a').text(columns.join(' | '));
    doc.moveTo(40, doc.y + 2).lineTo(800, doc.y + 2).stroke('#cbd5e1');
    doc.moveDown(0.4);

    for (const row of rows.slice(0, 150)) {
      const line = row.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').slice(0, 35)).join(' | ');
      doc.fontSize(7.5).fillColor('#334155').text(line);
      if (doc.y > 530) {
        doc.addPage();
      }
    }

    if (rows.length === 0) {
      doc.fontSize(10).fillColor('#64748b').text('No matching records found for the selected criteria.');
    }

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

async function writeXlsxFile(
  filePath: string,
  title: string,
  summary: string,
  columns: string[],
  rows: Array<Array<string | number>>,
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Global Export Intelligence (GEI)';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Report Data');
  sheet.addRow(['GLOBAL EXPORT INTELLIGENCE (GEI)']);
  sheet.addRow([title]);
  sheet.addRow([`Generated: ${new Date().toISOString()}`]);
  sheet.addRow([summary]);
  sheet.addRow([]);

  const headerRow = sheet.addRow(columns);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };

  for (const row of rows) {
    sheet.addRow(row.map((cell) => safeSpreadsheetCell(cell)));
  }

  sheet.columns.forEach((col) => {
    col.width = 22;
  });

  await workbook.xlsx.writeFile(filePath);
}

function safeSpreadsheetCell(value: string | number): string | number {
  if (typeof value !== 'string') return value;
  return /^[\s\u0000-\u001f]*[=+@\-]/.test(value) ? `'${value}` : value;
}

export async function generateReport(input: GenerateReportInput) {
  const dir = ensureReportsDir();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const title = input.title?.trim() || `${input.reportType.replace(/_/g, ' ')} Report`;
  const ext = input.format.toLowerCase();
  const fileName = `GEI_${input.reportType}_${timestamp}_${randomUUID()}.${ext}`;
  const filePath = path.join(dir, fileName);

  const dataset = await fetchReportDataset(input);

  const persistBytes = env.GEI_REPORT_STORAGE === 'postgres';
  let report;
  try {
    if (input.format === 'PDF') {
      await writePdfFile(filePath, title, dataset.summary, dataset.columns, dataset.rows, input.searchParameters);
    } else if (input.format === 'XLSX') {
      await writeXlsxFile(filePath, title, dataset.summary, dataset.columns, dataset.rows);
    } else {
      const csvContent = stringify([dataset.columns, ...dataset.rows.map((row) => row.map(safeSpreadsheetCell))]);
      fs.writeFileSync(filePath, csvContent, 'utf-8');
    }

    const stats = fs.statSync(filePath);

    report = await prisma.report.create({
      data: {
        userId: input.userId,
        title,
        reportType: input.reportType,
        format: input.format,
        filePath: persistBytes ? '' : filePath,
        ...(persistBytes ? { content: { create: { bytes: new Uint8Array(await fs.promises.readFile(filePath)) } } } : {}),
        fileName,
        fileSizeBytes: stats.size,
        searchParameters: (input.searchParameters ?? {}) as Prisma.InputJsonValue,
        recordCount: dataset.rows.length,
        summary: dataset.summary,
      },
    });
  } finally {
    if (persistBytes || !report) await fs.promises.rm(filePath, { force: true });
  }

  await prisma.notification.create({
    data: {
      userId: input.userId,
      type: 'REPORT_GENERATED',
      title: `Report Ready: ${title}`,
      message: `${input.format} report generated with ${dataset.rows.length} records.`,
      link: '/reports',
    },
  });

  return report;
}
