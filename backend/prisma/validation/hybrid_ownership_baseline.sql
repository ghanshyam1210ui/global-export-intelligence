-- READ ONLY baseline. Run before migration and again immediately after migration
-- (old Buyer columns are intentionally retained) against the same isolated database.
-- Save both outputs in the rehearsal record and compare counts and duplicate groups.
BEGIN TRANSACTION READ ONLY;

SELECT 'Buyer' AS relation, count(*) AS rows FROM "Buyer"
UNION ALL SELECT 'Buyer with owner', count(*) FROM "Buyer" WHERE "createdById" IS NOT NULL
UNION ALL SELECT 'Buyer ownerless', count(*) FROM "Buyer" WHERE "createdById" IS NULL
UNION ALL SELECT 'Buyer with search', count(*) FROM "Buyer" WHERE "searchId" IS NOT NULL
UNION ALL SELECT 'Buyer without search', count(*) FROM "Buyer" WHERE "searchId" IS NULL
UNION ALL SELECT 'BuyerNote', count(*) FROM "BuyerNote"
UNION ALL SELECT 'BuyerNote ownerless', count(*) FROM "BuyerNote" WHERE "userId" IS NULL
UNION ALL SELECT 'BuyerActivity', count(*) FROM "BuyerActivity"
UNION ALL SELECT 'BuyerActivity ownerless', count(*) FROM "BuyerActivity" WHERE "userId" IS NULL
UNION ALL SELECT 'AIAnalysis', count(*) FROM "AIAnalysis"
UNION ALL SELECT 'DiscoverySearch ownerless', count(*) FROM "DiscoverySearch" WHERE "userId" IS NULL
UNION ALL SELECT 'Automation ownerless', count(*) FROM "Automation" WHERE "userId" IS NULL
UNION ALL SELECT 'EmailCampaign ownerless', count(*) FROM "EmailCampaign" WHERE "userId" IS NULL
UNION ALL SELECT 'Report ownerless', count(*) FROM "Report" WHERE "userId" IS NULL
UNION ALL SELECT 'Notification ownerless', count(*) FROM "Notification" WHERE "userId" IS NULL
UNION ALL SELECT 'EmailLog', count(*) FROM "EmailLog"
UNION ALL SELECT 'EmailLog with campaign owner', count(*) FROM "EmailLog" l JOIN "EmailCampaign" c ON c."id" = l."campaignId" WHERE c."userId" IS NOT NULL
UNION ALL SELECT 'EmailSuppression', count(*) FROM "EmailSuppression"
UNION ALL SELECT 'EmailTemplate ownerless', count(*) FROM "EmailTemplate" WHERE "userId" IS NULL;

SELECT 'duplicate normalizedName groups' AS check_name, count(*) AS groups
FROM (SELECT "normalizedName" FROM "Buyer" GROUP BY "normalizedName" HAVING count(*) > 1) d
UNION ALL
SELECT 'duplicate normalizedDomain groups', count(*)
FROM (SELECT "normalizedDomain" FROM "Buyer" WHERE "normalizedDomain" IS NOT NULL GROUP BY "normalizedDomain" HAVING count(*) > 1) d
UNION ALL
SELECT 'duplicate businessEmail groups', count(*)
FROM (SELECT lower("businessEmail") FROM "Buyer" WHERE "businessEmail" IS NOT NULL GROUP BY lower("businessEmail") HAVING count(*) > 1) d;

COMMIT;
