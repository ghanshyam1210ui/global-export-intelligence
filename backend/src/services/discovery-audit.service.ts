import type { VerificationStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import {
  isDataProviderHost,
  isDirectoryHost,
  isLikelyArticleOrCategoryPage,
  isSocialOrMarketplaceHost,
} from './discovery-classifier.service.js';

export type AuditSuggestedCategory =
  | 'DIRECTORY'
  | 'DATA_PROVIDER'
  | 'SUPPLIER_OR_MANUFACTURER'
  | 'NON_BUYER_OR_ARTICLE'
  | 'LOW_EVIDENCE'
  | 'LIKELY_VALID';

export interface DiscoveryAuditRecord {
  buyerId: string;
  companyName: string;
  website: string | null;
  sourceUrl: string | null;
  sourceProvider: string | null;
  verificationStatus: VerificationStatus;
  buyerType: string;
  country: string;
  createdAt: Date;
  suggestedCategory: AuditSuggestedCategory;
  flags: string[];
  recommendedAction: 'REVIEW_AND_REJECT' | 'NEEDS_MANUAL_REVIEW' | 'KEEP_FOR_VERIFICATION';
}

export interface DiscoveryAuditReport {
  readOnly: true;
  generatedAt: string;
  totalInspected: number;
  flaggedCount: number;
  byCategory: Record<AuditSuggestedCategory, number>;
  records: DiscoveryAuditRecord[];
}

const SUPPLIER_SIGNALS = /\b(manufacturer|exporter|exporting|supplier|oem|odm|factory|producer|we manufacture|we export|leading manufacturer)\b/i;
const BUYER_SIGNALS = /\b(importer|importing|distributor|wholesaler|wholesale|procurement|sourcing|retailer|stockist|we import|we buy|looking for suppliers)\b/i;
const DATA_PROVIDER_SIGNALS = /\b(import data|export data|shipment data|customs data|bill of lading|trade data|hs code data|buyers list)\b/i;
const DIRECTORY_SIGNALS = /\b(b2b marketplace|suppliers directory|manufacturers directory|yellow pages|find suppliers|verified suppliers)\b/i;

export function classifyExistingRecordForAudit(record: {
  id: string;
  companyName: string;
  website: string | null;
  sourceUrl: string | null;
  sourceProvider: string | null;
  verificationStatus: VerificationStatus;
  buyerType: string;
  country: string;
  createdAt: Date;
  rawExtractedData: unknown;
}): DiscoveryAuditRecord {
  const flags: string[] = [];
  const raw = (record.rawExtractedData && typeof record.rawExtractedData === 'object'
    ? record.rawExtractedData
    : {}) as Record<string, unknown>;
  const snippet = typeof raw.snippet === 'string' ? raw.snippet : '';
  const pageDescription = typeof raw.pageDescription === 'string' ? raw.pageDescription : '';
  const combinedText = `${record.companyName} ${snippet} ${pageDescription}`.trim();

  const urlsToCheck = [record.sourceUrl, record.website].filter((u): u is string => Boolean(u));

  const isDataProvider =
    urlsToCheck.some((u) => isDataProviderHost(u)) || DATA_PROVIDER_SIGNALS.test(combinedText);
  if (isDataProvider) {
    flags.push('Matches known import/trade data provider domain or shipment-data keywords.');
  }

  const isDirectory =
    urlsToCheck.some((u) => isDirectoryHost(u) || isSocialOrMarketplaceHost(u)) ||
    DIRECTORY_SIGNALS.test(combinedText);
  if (isDirectory) {
    flags.push('Matches B2B directory, marketplace, or third-party listing domain/keywords.');
  }

  const isArticle = urlsToCheck.some((u) => isLikelyArticleOrCategoryPage(u, record.companyName));
  if (isArticle) {
    flags.push('URL or title matches a generic article, blog, category, or listicle page.');
  }

  const hasSupplierSignal = SUPPLIER_SIGNALS.test(combinedText);
  const hasBuyerSignal = BUYER_SIGNALS.test(combinedText);
  if (hasSupplierSignal && !hasBuyerSignal) {
    flags.push('Text indicates supplier/manufacturer/exporter activity without evidence of buying or importing.');
  }

  if (!record.website && !record.sourceUrl) {
    flags.push('Missing both official website and source URL.');
  }

  let suggestedCategory: AuditSuggestedCategory = 'LIKELY_VALID';
  let recommendedAction: DiscoveryAuditRecord['recommendedAction'] = 'KEEP_FOR_VERIFICATION';

  if (isDataProvider) {
    suggestedCategory = 'DATA_PROVIDER';
    recommendedAction = 'REVIEW_AND_REJECT';
  } else if (isDirectory) {
    suggestedCategory = 'DIRECTORY';
    recommendedAction = 'REVIEW_AND_REJECT';
  } else if (isArticle) {
    suggestedCategory = 'NON_BUYER_OR_ARTICLE';
    recommendedAction = 'REVIEW_AND_REJECT';
  } else if (hasSupplierSignal && !hasBuyerSignal) {
    suggestedCategory = 'SUPPLIER_OR_MANUFACTURER';
    recommendedAction = 'REVIEW_AND_REJECT';
  } else if (flags.length > 0 || !hasBuyerSignal) {
    suggestedCategory = 'LOW_EVIDENCE';
    recommendedAction = 'NEEDS_MANUAL_REVIEW';
    if (!hasBuyerSignal && flags.length === 0) {
      flags.push('No explicit importer/buyer/distributor keywords found in stored metadata.');
    }
  }

  return {
    buyerId: record.id,
    companyName: record.companyName,
    website: record.website,
    sourceUrl: record.sourceUrl,
    sourceProvider: record.sourceProvider,
    verificationStatus: record.verificationStatus,
    buyerType: record.buyerType,
    country: record.country,
    createdAt: record.createdAt,
    suggestedCategory,
    flags,
    recommendedAction,
  };
}

export async function auditExistingDiscoveryRecords(options?: {
  sourceProvider?: string;
  verificationStatus?: VerificationStatus;
  limit?: number;
}): Promise<DiscoveryAuditReport> {
  const limit = Math.min(200, Math.max(1, options?.limit ?? 100));
  const buyers = await prisma.buyer.findMany({
    where: {
      ...(options?.sourceProvider ? { sourceProvider: options.sourceProvider } : {}),
      ...(options?.verificationStatus
        ? { verificationStatus: options.verificationStatus }
        : { verificationStatus: { in: ['PENDING', 'UNVERIFIED', 'PARTIALLY_VERIFIED'] } }),
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true,
      companyName: true,
      website: true,
      sourceUrl: true,
      sourceProvider: true,
      verificationStatus: true,
      buyerType: true,
      country: true,
      createdAt: true,
      rawExtractedData: true,
    },
  });

  const byCategory: Record<AuditSuggestedCategory, number> = {
    DIRECTORY: 0,
    DATA_PROVIDER: 0,
    SUPPLIER_OR_MANUFACTURER: 0,
    NON_BUYER_OR_ARTICLE: 0,
    LOW_EVIDENCE: 0,
    LIKELY_VALID: 0,
  };

  const records = buyers.map((b) => {
    const audited = classifyExistingRecordForAudit(b);
    byCategory[audited.suggestedCategory]++;
    return audited;
  });

  const flaggedCount = records.filter((r) => r.suggestedCategory !== 'LIKELY_VALID').length;

  return {
    readOnly: true,
    generatedAt: new Date().toISOString(),
    totalInspected: records.length,
    flaggedCount,
    byCategory,
    records,
  };
}
