import { summarizeSearch } from '../utils/discovery-summary.js';
import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/overview', requireAuth, async (req, res) => {
  const userId = req.user!.id;
  const [
    verifiedBuyers, myCrmBuyers, pendingVerification, highQualityBuyers, marketOpportunityCount,
    countryGroup, industryGroup, recentSearches, recentAutomationRuns, campaigns, recentReports,
    unreadNotifications, favoriteCount, upcomingFollowUps,
  ] = await Promise.all([
    prisma.buyer.count({ where: { verificationStatus: 'VERIFIED' } }),
    prisma.buyerCRM.count({ where: { userId } }),
    prisma.buyer.count({ where: { verificationStatus: 'PENDING', crmProfiles: { some: { userId } } } }),
    prisma.aIAnalysis.count({ where: { userId, overallScore: { gte: 75 } } }),
    prisma.marketOpportunity.count(),
    prisma.buyer.groupBy({
      by: ['country'], where: { verificationStatus: 'VERIFIED' }, _count: { id: true },
      orderBy: { _count: { id: 'desc' } }, take: 10,
    }),
    prisma.buyer.groupBy({
      by: ['industry'], where: { verificationStatus: 'VERIFIED' }, _count: { id: true },
      orderBy: { _count: { id: 'desc' } }, take: 10,
    }),
    prisma.discoverySearch.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 5 }),
    prisma.automationRun.findMany({
      where: { automation: { userId } },
      include: { automation: { select: { name: true, productName: true, targetCountry: true } } },
      orderBy: { createdAt: 'desc' }, take: 5,
    }),
    prisma.emailCampaign.findMany({
      where: { userId }, select: { id: true, status: true, sentCount: true, failedCount: true, skippedCount: true, totalTargets: true },
    }),
    prisma.report.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 5 }),
    prisma.notification.count({ where: { userId, isRead: false } }),
    prisma.buyerCRM.count({ where: { userId, isFavorite: true } }),
    prisma.buyerCRM.count({ where: { userId, followUpDate: { gte: new Date() } } }),
  ]);

  const emailStats = campaigns.reduce((acc, campaign) => {
    acc.totalCampaigns += 1;
    acc.totalSent += campaign.sentCount;
    acc.totalFailed += campaign.failedCount;
    acc.totalSkipped += campaign.skippedCount;
    return acc;
  }, { totalCampaigns: 0, totalSent: 0, totalFailed: 0, totalSkipped: 0 });

  res.json({ success: true, data: {
    global: { verifiedBuyers, marketOpportunityCount },
    personal: { myCrmBuyers, pendingVerification, highQualityBuyers, unreadNotifications, favoriteCount, upcomingFollowUps },
    metrics: { totalBuyers: verifiedBuyers, verifiedBuyers, pendingVerification, highQualityBuyers, unreadNotifications, myCrmBuyers, marketOpportunityCount },
    countryDistribution: countryGroup.map((row) => ({ country: row.country, count: row._count.id })),
    industryDistribution: industryGroup.map((row) => ({ industry: row.industry || 'Unspecified', count: row._count.id })),
    recentSearches: recentSearches.map(summarizeSearch), recentAutomationRuns, emailStats, recentReports,
  } });
});

export default router;
