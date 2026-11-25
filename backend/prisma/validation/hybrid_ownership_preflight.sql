-- READ ONLY. Run only against an isolated staging copy before the expand migration.
-- This file is outside prisma/migrations and is never auto-applied by Prisma.
BEGIN TRANSACTION READ ONLY;

DO $preflight$
BEGIN
  IF to_regclass('"User"') IS NULL OR to_regclass('"Buyer"') IS NULL
     OR to_regclass('"DiscoverySearch"') IS NULL OR to_regclass('"BuyerNote"') IS NULL
     OR to_regclass('"BuyerActivity"') IS NULL OR to_regclass('"AIAnalysis"') IS NULL
     OR to_regclass('"EmailCampaign"') IS NULL OR to_regclass('"EmailLog"') IS NULL
     OR to_regclass('"EmailSuppression"') IS NULL OR to_regclass('"EmailTemplate"') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: expected initial migration tables are missing';
  END IF;

  IF to_regclass('"BuyerCRM"') IS NOT NULL OR to_regclass('"DiscoveryResult"') IS NOT NULL
     OR to_regclass('"LegacyBuyerCRM"') IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: hybrid target tables already exist; stop and inspect the database';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND (
      (table_name = 'AIAnalysis' AND column_name = 'userId') OR
      (table_name = 'EmailLog' AND column_name = 'userId') OR
      (table_name = 'EmailTemplate' AND column_name = 'isSystem') OR
      (table_name = 'EmailSuppression' AND column_name = 'userId')
    )
  ) THEN
    RAISE EXCEPTION 'Preflight failed: hybrid target columns already exist; stop and inspect the database';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "Buyer" b LEFT JOIN "User" u ON u."id" = b."createdById"
    WHERE b."createdById" IS NOT NULL AND u."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Preflight failed: Buyer.createdById has orphan user references';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "Buyer" b LEFT JOIN "DiscoverySearch" s ON s."id" = b."searchId"
    WHERE b."searchId" IS NOT NULL AND s."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Preflight failed: Buyer.searchId has orphan search references';
  END IF;
END
$preflight$;

SELECT 'preflight passed; capture baseline output next' AS status;
COMMIT;
