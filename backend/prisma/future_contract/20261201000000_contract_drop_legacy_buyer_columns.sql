-- FUTURE CONTRACT TEMPLATE — NOT A PRISMA MIGRATION.
-- This directory is outside prisma/migrations and prisma migrate deploy will not
-- discover this file. Do not copy/promote it until an independent staging review,
-- verified backup, and explicit release approval are complete.
-- LegacyBuyerCRM is intentionally retained after this contract for reconciliation.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('"Buyer"') IS NULL OR to_regclass('"LegacyBuyerCRM"') IS NULL
     OR to_regclass('"BuyerCRM"') IS NULL OR to_regclass('"DiscoveryResult"') IS NULL THEN
    RAISE EXCEPTION 'Contract preflight failed: hybrid expand objects are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'Buyer' AND column_name = 'isFavorite'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'Buyer' AND column_name = 'createdById'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'Buyer' AND column_name = 'searchId'
  ) THEN
    RAISE EXCEPTION 'Contract preflight failed: expected legacy Buyer columns are absent; stop and inspect migration state';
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
    RAISE EXCEPTION 'Contract preflight failed: legacy archive no longer matches the retained Buyer snapshot';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "Buyer" b
    LEFT JOIN "DiscoveryResult" r ON r."id" = 'result_legacy_' || b."id"
    WHERE b."searchId" IS NOT NULL
      AND (r."id" IS NULL OR r."searchId" IS DISTINCT FROM b."searchId" OR r."buyerId" IS DISTINCT FROM b."id")
  ) THEN
    RAISE EXCEPTION 'Contract preflight failed: original discovery provenance is missing or differs';
  END IF;
END
$preflight$;

-- Remove only the obsolete single-owner representation. Buyer IDs and all new
-- BuyerCRM, DiscoveryResult, and LegacyBuyerCRM rows remain in place.
ALTER TABLE "Buyer" DROP CONSTRAINT "Buyer_createdById_fkey";
ALTER TABLE "Buyer" DROP CONSTRAINT "Buyer_searchId_fkey";
DROP INDEX "Buyer_aiScore_idx";
ALTER TABLE "Buyer" DROP COLUMN "isFavorite";
ALTER TABLE "Buyer" DROP COLUMN "followUpStatus";
ALTER TABLE "Buyer" DROP COLUMN "followUpDate";
ALTER TABLE "Buyer" DROP COLUMN "tags";
ALTER TABLE "Buyer" DROP COLUMN "segment";
ALTER TABLE "Buyer" DROP COLUMN "aiScore";
ALTER TABLE "Buyer" DROP COLUMN "aiCategory";
ALTER TABLE "Buyer" DROP COLUMN "createdById";
ALTER TABLE "Buyer" DROP COLUMN "searchId";

-- The global suppression uniqueness was kept during expand. Replace it only after
-- application cutover and validation of per-user suppression behavior.
DROP INDEX "EmailSuppression_email_key";

COMMIT;
