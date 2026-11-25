-- READ ONLY post-backfill validation. Run against the isolated staging database
-- after the expand migration and before the new application/workers are started.
-- Keep the matching pre-migration baseline output with the rehearsal evidence.
BEGIN TRANSACTION READ ONLY;

SELECT 'Buyer source rows' AS check_name, count(*) AS rows FROM "Buyer"
UNION ALL SELECT 'LegacyBuyerCRM rows', count(*) FROM "LegacyBuyerCRM"
UNION ALL SELECT 'BuyerCRM rows created by migration', count(*) FROM "BuyerCRM" WHERE left("id", 11) = 'crm_legacy_'
UNION ALL SELECT 'Expected BuyerCRM rows', count(*) FROM "Buyer" WHERE "createdById" IS NOT NULL
UNION ALL SELECT 'DiscoveryResult rows created by migration', count(*) FROM "DiscoveryResult" WHERE left("id", 14) = 'result_legacy_'
UNION ALL SELECT 'Expected DiscoveryResult rows', count(*) FROM "Buyer" WHERE "searchId" IS NOT NULL
UNION ALL SELECT 'Historical AIAnalysis rows ownerless', count(*) FROM "AIAnalysis" WHERE "userId" IS NULL
UNION ALL SELECT 'Historical AIAnalysis rows with owner (must be zero before app starts)', count(*) FROM "AIAnalysis" WHERE "userId" IS NOT NULL
UNION ALL SELECT 'Ownerless BuyerNote rows', count(*) FROM "BuyerNote" WHERE "userId" IS NULL
UNION ALL SELECT 'Ownerless BuyerActivity rows', count(*) FROM "BuyerActivity" WHERE "userId" IS NULL
UNION ALL SELECT 'Ownerless Automation rows', count(*) FROM "Automation" WHERE "userId" IS NULL
UNION ALL SELECT 'Ownerless EmailCampaign rows', count(*) FROM "EmailCampaign" WHERE "userId" IS NULL
UNION ALL SELECT 'Ownerless Report rows', count(*) FROM "Report" WHERE "userId" IS NULL
UNION ALL SELECT 'Ownerless Notification rows', count(*) FROM "Notification" WHERE "userId" IS NULL
UNION ALL SELECT 'Ownerless EmailSuppression rows', count(*) FROM "EmailSuppression" WHERE "userId" IS NULL;

DO $validate$
BEGIN
  IF (SELECT count(*) FROM "LegacyBuyerCRM") <> (SELECT count(*) FROM "Buyer") THEN
    RAISE EXCEPTION 'Validation failed: LegacyBuyerCRM row count differs from Buyer';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Buyer" b JOIN "LegacyBuyerCRM" l ON l."buyerId" = b."id"
    WHERE l."legacyOwnerId" IS DISTINCT FROM b."createdById"
       OR l."isFavorite" IS DISTINCT FROM b."isFavorite"
       OR l."followUpStatus" IS DISTINCT FROM b."followUpStatus"
       OR l."followUpDate" IS DISTINCT FROM b."followUpDate"
       OR l."tags" IS DISTINCT FROM b."tags"
       OR l."segment" IS DISTINCT FROM b."segment"
       OR l."aiScore" IS DISTINCT FROM b."aiScore"
       OR l."aiCategory" IS DISTINCT FROM b."aiCategory"
  ) THEN
    RAISE EXCEPTION 'Validation failed: one or more legacy CRM fields differ from LegacyBuyerCRM';
  END IF;
  IF (SELECT count(*) FROM "BuyerCRM" WHERE left("id", 11) = 'crm_legacy_') <>
     (SELECT count(*) FROM "Buyer" WHERE "createdById" IS NOT NULL) THEN
    RAISE EXCEPTION 'Validation failed: attributable BuyerCRM count differs from source';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Buyer" b JOIN "BuyerCRM" c ON c."id" = 'crm_legacy_' || b."id"
    WHERE c."userId" IS DISTINCT FROM b."createdById"
       OR c."buyerId" IS DISTINCT FROM b."id"
       OR c."isFavorite" IS DISTINCT FROM b."isFavorite"
       OR c."followUpStatus" IS DISTINCT FROM b."followUpStatus"
       OR c."followUpDate" IS DISTINCT FROM b."followUpDate"
       OR c."tags" IS DISTINCT FROM b."tags"
       OR c."segment" IS DISTINCT FROM b."segment"
       OR c."aiScore" IS DISTINCT FROM b."aiScore"
       OR c."aiCategory" IS DISTINCT FROM b."aiCategory"
       OR c."createdAt" IS DISTINCT FROM b."createdAt"
       OR c."updatedAt" IS DISTINCT FROM b."updatedAt"
  ) THEN
    RAISE EXCEPTION 'Validation failed: one or more BuyerCRM values differ from source';
  END IF;
  IF (SELECT count(*) FROM "DiscoveryResult" WHERE left("id", 14) = 'result_legacy_') <>
     (SELECT count(*) FROM "Buyer" WHERE "searchId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Validation failed: DiscoveryResult count differs from source';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Buyer" b JOIN "DiscoveryResult" r ON r."id" = 'result_legacy_' || b."id"
    WHERE r."searchId" IS DISTINCT FROM b."searchId" OR r."buyerId" IS DISTINCT FROM b."id"
  ) THEN
    RAISE EXCEPTION 'Validation failed: discovery provenance differs from source';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "EmailLog" l JOIN "EmailCampaign" c ON c."id" = l."campaignId"
    WHERE c."userId" IS NOT NULL AND l."userId" IS DISTINCT FROM c."userId"
  ) THEN
    RAISE EXCEPTION 'Validation failed: attributable EmailLog ownership differs from campaign';
  END IF;
  IF EXISTS (SELECT 1 FROM "AIAnalysis" WHERE "userId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Validation failed: historical AIAnalysis rows must remain ownerless before app startup';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "BuyerCRM" c LEFT JOIN "User" u ON u."id" = c."userId" LEFT JOIN "Buyer" b ON b."id" = c."buyerId"
    WHERE u."id" IS NULL OR b."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "DiscoveryResult" r LEFT JOIN "DiscoverySearch" s ON s."id" = r."searchId" LEFT JOIN "Buyer" b ON b."id" = r."buyerId"
    WHERE s."id" IS NULL OR b."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "EmailLog" l LEFT JOIN "User" u ON u."id" = l."userId"
    WHERE l."userId" IS NOT NULL AND u."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Validation failed: an ownership or provenance foreign key is orphaned';
  END IF;
END
$validate$;

COMMIT;
