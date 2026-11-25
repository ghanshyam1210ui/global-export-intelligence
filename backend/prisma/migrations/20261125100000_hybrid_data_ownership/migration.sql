-- EXPAND + BACKFILL only. This migration deliberately preserves every old Buyer
-- column, FK, and index. Column removal belongs in a separately approved contract
-- migration kept outside prisma/migrations until validation and release approval.
-- Prisma ORM 6 does not wrap PostgreSQL migrations in a transaction by default;
-- explicit transaction boundaries make this migration all-or-nothing on PostgreSQL.
BEGIN;

DO $preflight$
DECLARE
  required_column RECORD;
BEGIN
  IF to_regclass('"User"') IS NULL OR to_regclass('"Buyer"') IS NULL
     OR to_regclass('"DiscoverySearch"') IS NULL OR to_regclass('"AIAnalysis"') IS NULL
     OR to_regclass('"BuyerNote"') IS NULL OR to_regclass('"BuyerActivity"') IS NULL
     OR to_regclass('"EmailCampaign"') IS NULL OR to_regclass('"EmailLog"') IS NULL
     OR to_regclass('"EmailSuppression"') IS NULL OR to_regclass('"EmailTemplate"') IS NULL THEN
    RAISE EXCEPTION 'Hybrid ownership migration preflight failed: expected baseline tables are missing';
  END IF;

  IF to_regclass('"BuyerCRM"') IS NOT NULL OR to_regclass('"DiscoveryResult"') IS NOT NULL
     OR to_regclass('"LegacyBuyerCRM"') IS NOT NULL THEN
    RAISE EXCEPTION 'Hybrid ownership migration preflight failed: target table already exists; inspect partial/manual changes before retrying';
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
    RAISE EXCEPTION 'Hybrid ownership migration preflight failed: one or more target columns already exist; inspect partial/manual changes before retrying';
  END IF;

  IF to_regtype('"FollowUpStatus"') IS NULL THEN
    RAISE EXCEPTION 'Hybrid ownership migration preflight failed: FollowUpStatus enum is missing';
  END IF;

  FOR required_column IN
    SELECT * FROM (VALUES
      ('Buyer','id'), ('Buyer','createdById'), ('Buyer','searchId'),
      ('Buyer','isFavorite'), ('Buyer','followUpStatus'), ('Buyer','followUpDate'),
      ('Buyer','tags'), ('Buyer','segment'), ('Buyer','aiScore'), ('Buyer','aiCategory'),
      ('Buyer','createdAt'), ('Buyer','updatedAt'),
      ('AIAnalysis','buyerId'), ('EmailLog','campaignId'), ('EmailCampaign','userId'),
      ('EmailSuppression','email'), ('EmailTemplate','userId')
    ) AS expected(table_name, column_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = required_column.table_name
        AND column_name = required_column.column_name
    ) THEN
      RAISE EXCEPTION 'Hybrid ownership migration preflight failed: missing %.% column', required_column.table_name, required_column.column_name;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM "Buyer" b LEFT JOIN "User" u ON u."id" = b."createdById"
    WHERE b."createdById" IS NOT NULL AND u."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Hybrid ownership migration preflight failed: Buyer.createdById contains an orphan user reference';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "Buyer" b LEFT JOIN "DiscoverySearch" s ON s."id" = b."searchId"
    WHERE b."searchId" IS NOT NULL AND s."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Hybrid ownership migration preflight failed: Buyer.searchId contains an orphan search reference';
  END IF;
END
$preflight$;

CREATE TABLE "BuyerCRM" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "followUpStatus" "FollowUpStatus" NOT NULL DEFAULT 'NONE',
    "followUpDate" TIMESTAMP(3),
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "segment" TEXT,
    "aiScore" INTEGER,
    "aiCategory" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BuyerCRM_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DiscoveryResult" (
    "id" TEXT NOT NULL,
    "searchId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscoveryResult_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LegacyBuyerCRM" (
    "id" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "legacyOwnerId" TEXT,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "followUpStatus" "FollowUpStatus" NOT NULL DEFAULT 'NONE',
    "followUpDate" TIMESTAMP(3),
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "segment" TEXT,
    "aiScore" INTEGER,
    "aiCategory" TEXT,
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LegacyBuyerCRM_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "AIAnalysis" ADD COLUMN "userId" TEXT;
ALTER TABLE "EmailLog" ADD COLUMN "userId" TEXT;
ALTER TABLE "EmailTemplate" ADD COLUMN "isSystem" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EmailSuppression" ADD COLUMN "userId" TEXT;

-- New uniqueness rules coexist with the old global suppression index during expand.
CREATE UNIQUE INDEX "BuyerCRM_userId_buyerId_key" ON "BuyerCRM"("userId", "buyerId");
CREATE UNIQUE INDEX "LegacyBuyerCRM_buyerId_key" ON "LegacyBuyerCRM"("buyerId");
CREATE UNIQUE INDEX "DiscoveryResult_searchId_buyerId_key" ON "DiscoveryResult"("searchId", "buyerId");
CREATE UNIQUE INDEX "EmailSuppression_userId_email_key" ON "EmailSuppression"("userId", "email");
CREATE INDEX "BuyerCRM_userId_isFavorite_idx" ON "BuyerCRM"("userId", "isFavorite");
CREATE INDEX "BuyerCRM_userId_followUpStatus_idx" ON "BuyerCRM"("userId", "followUpStatus");
CREATE INDEX "DiscoveryResult_buyerId_idx" ON "DiscoveryResult"("buyerId");
CREATE INDEX "AIAnalysis_userId_buyerId_idx" ON "AIAnalysis"("userId", "buyerId");
CREATE INDEX "EmailLog_userId_idx" ON "EmailLog"("userId");
CREATE INDEX "BuyerNote_userId_buyerId_idx" ON "BuyerNote"("userId", "buyerId");
CREATE INDEX "BuyerActivity_userId_createdAt_idx" ON "BuyerActivity"("userId", "createdAt");
CREATE INDEX "EmailTemplate_userId_idx" ON "EmailTemplate"("userId");
CREATE INDEX "EmailCampaign_userId_createdAt_idx" ON "EmailCampaign"("userId", "createdAt");

ALTER TABLE "BuyerCRM" ADD CONSTRAINT "BuyerCRM_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BuyerCRM" ADD CONSTRAINT "BuyerCRM_buyerId_fkey"
  FOREIGN KEY ("buyerId") REFERENCES "Buyer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DiscoveryResult" ADD CONSTRAINT "DiscoveryResult_searchId_fkey"
  FOREIGN KEY ("searchId") REFERENCES "DiscoverySearch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DiscoveryResult" ADD CONSTRAINT "DiscoveryResult_buyerId_fkey"
  FOREIGN KEY ("buyerId") REFERENCES "Buyer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AIAnalysis" ADD CONSTRAINT "AIAnalysis_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmailSuppression" ADD CONSTRAINT "EmailSuppression_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Create one personal CRM row only when legacy ownership is explicitly known.
INSERT INTO "BuyerCRM" (
    "id", "userId", "buyerId", "isFavorite", "followUpStatus", "followUpDate",
    "tags", "segment", "aiScore", "aiCategory", "createdAt", "updatedAt"
)
SELECT
    'crm_legacy_' || b."id", b."createdById", b."id", b."isFavorite", b."followUpStatus",
    b."followUpDate", b."tags", b."segment", b."aiScore", b."aiCategory", b."createdAt", b."updatedAt"
FROM "Buyer" b
WHERE b."createdById" IS NOT NULL;

-- Preserve original discovery provenance without changing Buyer.searchId or its FK.
INSERT INTO "DiscoveryResult" ("id", "searchId", "buyerId")
SELECT 'result_legacy_' || b."id", b."searchId", b."id"
FROM "Buyer" b
WHERE b."searchId" IS NOT NULL;

-- Keep an initial reconciliation snapshot of the legacy CRM fields for every buyer,
-- including null-owner rows. This is additive; original Buyer columns remain intact.
INSERT INTO "LegacyBuyerCRM" (
    "id", "buyerId", "legacyOwnerId", "isFavorite", "followUpStatus", "followUpDate",
    "tags", "segment", "aiScore", "aiCategory"
)
SELECT
    'legacy_' || b."id", b."id", b."createdById", b."isFavorite", b."followUpStatus",
    b."followUpDate", b."tags", b."segment", b."aiScore", b."aiCategory"
FROM "Buyer" b;

-- Campaign ownership is direct evidence; logs without an owned campaign remain null.
UPDATE "EmailLog" l SET "userId" = c."userId"
FROM "EmailCampaign" c
WHERE l."campaignId" = c."id" AND c."userId" IS NOT NULL;

-- Historical AIAnalysis.userId intentionally remains NULL: Buyer.createdById does not
-- prove who authored each analysis. Future analyses are written with an explicit owner.

DO $validate$
BEGIN
  IF (SELECT count(*) FROM "LegacyBuyerCRM") <> (SELECT count(*) FROM "Buyer") THEN
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: LegacyBuyerCRM row count differs from Buyer';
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
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: legacy Buyer CRM fields differ from archive';
  END IF;

  IF (SELECT count(*) FROM "BuyerCRM" WHERE left("id", 11) = 'crm_legacy_') <>
     (SELECT count(*) FROM "Buyer" WHERE "createdById" IS NOT NULL) THEN
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: attributable BuyerCRM row count differs';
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
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: BuyerCRM values differ from source';
  END IF;

  IF (SELECT count(*) FROM "DiscoveryResult" WHERE left("id", 14) = 'result_legacy_') <>
     (SELECT count(*) FROM "Buyer" WHERE "searchId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: DiscoveryResult row count differs';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "Buyer" b JOIN "DiscoveryResult" r ON r."id" = 'result_legacy_' || b."id"
    WHERE b."searchId" IS NOT NULL
      AND (r."searchId" IS DISTINCT FROM b."searchId" OR r."buyerId" IS DISTINCT FROM b."id")
  ) THEN
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: discovery provenance differs from source';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "EmailLog" l JOIN "EmailCampaign" c ON c."id" = l."campaignId"
    WHERE c."userId" IS NOT NULL AND l."userId" IS DISTINCT FROM c."userId"
  ) THEN
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: attributable EmailLog owner differs from campaign';
  END IF;

  IF EXISTS (SELECT 1 FROM "AIAnalysis" WHERE "userId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Hybrid ownership backfill validation failed: legacy AIAnalysis rows must remain ownerless';
  END IF;
END
$validate$;

COMMIT;
