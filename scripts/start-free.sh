#!/bin/sh
set -eu
cd "$(dirname "$0")/../backend"
: "${DATABASE_URL:?Set a direct PostgreSQL connection URL in the service secrets}"
: "${REDIS_URL:?Set a private Redis connection URL}"
: "${RENDER_EXTERNAL_URL:?Missing public service URL}"
export DIRECT_URL="${DIRECT_URL:-$DATABASE_URL}"
export FRONTEND_URL="${FRONTEND_URL:-$RENDER_EXTERNAL_URL}"
export BACKEND_PUBLIC_URL="$RENDER_EXTERNAL_URL"
export CORS_ORIGIN="${CORS_ORIGIN:-$FRONTEND_URL}"
export GOOGLE_REDIRECT_URI="${GOOGLE_REDIRECT_URI:-$FRONTEND_URL/api/integrations/gmail/callback}"
export GEI_SERVE_FRONTEND=true GEI_REPORT_STORAGE=postgres
export GEI_FRONTEND_RELEASE="${GEI_FRONTEND_RELEASE:-paper}"
if [ "$GEI_FRONTEND_RELEASE" = paper ]; then
  test -s ../frontend/releases/paper/index.html
else
  test -s ../frontend/dist/index.html
fi
../node_modules/.bin/prisma migrate deploy
exec node dist/index.js
