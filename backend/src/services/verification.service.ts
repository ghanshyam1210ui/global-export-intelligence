import dns from 'dns/promises';
import type { VerificationStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { NotFoundError } from '../utils/errors.js';
import { extractDomain } from '../utils/normalize.js';
import { safeFetchPublicUrl } from '../utils/safe-fetch.js';

export interface VerificationReport {
  buyerId: string;
  websiteReachable: boolean;
  websiteStatus: number | null;
  emailDomainHasMx: boolean;
  emailFormatValid: boolean;
  hasContactDetails: boolean;
  confidenceScore: number;
  status: VerificationStatus;
  notes: string;
}

export async function verifyBuyerRecord(buyerId: string, userId?: string): Promise<VerificationReport> {
  const buyer = await prisma.buyer.findUnique({ where: { id: buyerId } });
  if (!buyer) {
    throw new NotFoundError('Buyer not found');
  }

  let websiteReachable = false;
  let websiteStatus: number | null = null;

  if (buyer.website) {
    try {
      const res = await safeFetchPublicUrl(buyer.website, {
        method: 'GET',
        signal: AbortSignal.timeout(7000),
      });
      websiteStatus = res.status;
      websiteReachable = res.status >= 200 && res.status < 400;
    } catch {
      websiteReachable = false;
    }
  }

  const emailFormatValid = Boolean(
    buyer.businessEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyer.businessEmail),
  );

  let emailDomainHasMx = false;
  if (buyer.businessEmail && buyer.businessEmail.includes('@')) {
    const emailDomain = buyer.businessEmail.split('@')[1];
    try {
      const mx = await dns.resolveMx(emailDomain);
      emailDomainHasMx = Array.isArray(mx) && mx.length > 0;
    } catch {
      emailDomainHasMx = false;
    }
  } else if (buyer.website) {
    const domain = extractDomain(buyer.website);
    if (domain) {
      try {
        const mx = await dns.resolveMx(domain);
        emailDomainHasMx = Array.isArray(mx) && mx.length > 0;
      } catch {
        emailDomainHasMx = false;
      }
    }
  }

  const hasContactDetails = Boolean(buyer.businessEmail || buyer.publicPhone || buyer.contactPerson);

  let confidenceScore = 0;
  if (websiteReachable) confidenceScore += 40;
  if (emailDomainHasMx) confidenceScore += 25;
  if (emailFormatValid) confidenceScore += 15;
  if (hasContactDetails) confidenceScore += 20;

  let status: VerificationStatus = 'UNVERIFIED';
  if (websiteReachable && emailDomainHasMx && hasContactDetails) {
    status = 'VERIFIED';
  } else if (websiteReachable || emailDomainHasMx || hasContactDetails) {
    status = 'PARTIALLY_VERIFIED';
  }

  const notes = [
    `Website: ${buyer.website ? (websiteReachable ? `Reachable (HTTP ${websiteStatus})` : 'Unreachable') : 'Not provided'}`,
    `MX DNS: ${emailDomainHasMx ? 'Domain MX records present (does not confirm mailbox deliverability)' : 'No MX records verified'}`,
    `Contact Info: ${hasContactDetails ? 'Present' : 'Missing'}`,
    `Confidence: ${confidenceScore}/100`,
  ].join(' | ');

  await prisma.$transaction(async (tx) => {
    await tx.buyer.update({
      where: { id: buyer.id },
      data: {
        verificationStatus: status,
        verificationNotes: notes,
        verifiedAt: new Date(),
      },
    });

    await tx.buyerActivity.create({
      data: {
        buyerId: buyer.id,
        userId: userId ?? null,
        action: 'BUYER_VERIFIED',
        description: `Verification completed: ${status} (${notes})`,
      },
    });
  });

  return {
    buyerId: buyer.id,
    websiteReachable,
    websiteStatus,
    emailDomainHasMx,
    emailFormatValid,
    hasContactDetails,
    confidenceScore,
    status,
    notes,
  };
}
