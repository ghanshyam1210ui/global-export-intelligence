#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

TIMESTAMP="$(date +"%Y%m%d_%H%M%S")"
ARTIFACT_DIR="$PROJECT_ROOT/verification-artifacts"
mkdir -p "$ARTIFACT_DIR"
LOG_FILE="$ARTIFACT_DIR/final-verification-$TIMESTAMP.log"

exec > >(tee -a "$LOG_FILE") 2>&1

echo "============================================================"
echo "GLOBAL EXPORT INTELLIGENCE — FINAL LOCAL VERIFICATION"
echo "Timestamp: $(date -Iseconds)"
echo "Project Root: $PROJECT_ROOT"
echo "Log File: $LOG_FILE"
echo "============================================================"

if [[ ! -f "$PROJECT_ROOT/backend/.env" ]]; then
  echo "ERROR: backend/.env not found."
  exit 1
fi

# Derive isolated test database URLs from backend/.env without printing credentials
eval "$(
  node -e '
    const fs = require("fs");
    const envText = fs.readFileSync("backend/.env", "utf8");
    const m = envText.match(/^DATABASE_URL=(.+)$/m);
    if (!m) {
      console.error("ERROR: DATABASE_URL missing in backend/.env");
      process.exit(1);
    }
    const raw = m[1].trim().replace(/^["'\'']|["'\'']$/g, "");
    const u = new URL(raw);
    if (u.hostname !== "localhost" && u.hostname !== "127.0.0.1") {
      console.error("ERROR: Refusing non-local database host:", u.hostname);
      process.exit(1);
    }
    const prismaUrl = new URL(u.toString());
    prismaUrl.pathname = "/gei_test";
    const psqlUrl = new URL(u.toString());
    psqlUrl.pathname = "/gei_test";
    psqlUrl.searchParams.delete("schema");

    const q = (s) => "'"'"'" + s.replace(/'\''/g, "'\''\\'\'''\''") + "'"'"'";
    console.log("export DATABASE_URL=" + q(prismaUrl.toString()));
    console.log("export DIRECT_URL=" + q(prismaUrl.toString()));
    console.log("PSQL_TEST_URL=" + q(psqlUrl.toString()));
  '
)"

export GEI_INTEGRATION_TESTS=1
export REDIS_URL="redis://127.0.0.1:6380"
export REDIS_HOST="127.0.0.1"
export REDIS_PORT="6380"
export REPORTS_DIR="./storage/reports-test"

echo ""
echo "[Preflight 1/4] Verifying target PostgreSQL database identity..."
CURRENT_DB="$(psql "$PSQL_TEST_URL" -X -t -A -v ON_ERROR_STOP=1 -c "SELECT current_database();")"
if [[ "$CURRENT_DB" != "gei_test" ]]; then
  echo "ERROR: Expected current_database() = gei_test, got: $CURRENT_DB"
  exit 1
fi
echo "OK: Connected to isolated database '$CURRENT_DB' on localhost:5432"

echo "[Preflight 2/4] Verifying applied Prisma migrations on gei_test..."
MIGRATION_COUNT="$(psql "$PSQL_TEST_URL" -X -t -A -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM \"_prisma_migrations\" WHERE migration_name IN ('20261124162404_init', '20261125100000_hybrid_data_ownership') AND finished_at IS NOT NULL AND rolled_back_at IS NULL;")"
if [[ "$MIGRATION_COUNT" != "2" ]]; then
  echo "ERROR: Expected 2 applied migrations on gei_test, found: $MIGRATION_COUNT"
  exit 1
fi
echo "OK: Both required Prisma migrations are applied on gei_test"

echo "[Preflight 3/4] Verifying MarketOpportunity seed data on gei_test..."
MARKET_COUNT="$(psql "$PSQL_TEST_URL" -X -t -A -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM \"MarketOpportunity\";")"
if [[ "$MARKET_COUNT" -lt 4 ]]; then
  echo "ERROR: Expected at least 4 MarketOpportunity rows on gei_test, found: $MARKET_COUNT"
  exit 1
fi
echo "OK: MarketOpportunity count on gei_test = $MARKET_COUNT"

echo "[Preflight 4/4] Verifying dedicated test Redis at 127.0.0.1:6380..."
REDIS_PONG="$(redis-cli -h 127.0.0.1 -p 6380 ping)"
if [[ "$REDIS_PONG" != "PONG" ]]; then
  echo "ERROR: Expected PONG from Redis 127.0.0.1:6380, got: $REDIS_PONG"
  exit 1
fi
echo "OK: Test Redis 127.0.0.1:6380 returned PONG"

echo ""
echo "[1/7] Backend TypeScript check..."
npm --workspace=backend run typecheck

echo ""
echo "[2/7] Frontend TypeScript check..."
npm --workspace=frontend run typecheck

echo ""
echo "[3/7] Prisma schema validation..."
npm --workspace=backend run prisma:validate

echo ""
echo "[4/7] Production build (backend + frontend)..."
npm run build

echo ""
echo "[5/7] Backend non-integration test suite (unit, AI, security, API)..."
npm --workspace=backend run test

echo ""
echo "[6/7] Frontend test suite..."
npm --workspace=frontend run test

echo ""
echo "[7/7] Multi-user PostgreSQL & Redis integration test suite (gei_test + Redis 6380)..."
npm --workspace=backend run test:integration

echo ""
echo "[Post-check] Confirming final database identity remains gei_test..."
FINAL_DB="$(psql "$PSQL_TEST_URL" -X -t -A -v ON_ERROR_STOP=1 -c "SELECT current_database();")"
if [[ "$FINAL_DB" != "gei_test" ]]; then
  echo "ERROR: Final database identity mismatch: $FINAL_DB"
  exit 1
fi
echo "OK: Final database identity confirmed as '$FINAL_DB'"

echo ""
echo "============================================================"
echo "ALL LOCAL VERIFICATION CHECKS PASSED SUCCESSFULLY"
echo "Log saved to: $LOG_FILE"
echo "============================================================"
