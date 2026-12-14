BEGIN;
ALTER TABLE "DiscoverySearch" ADD COLUMN "diagnostics" JSONB;
COMMIT;
