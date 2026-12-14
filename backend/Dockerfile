FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
COPY backend/package.json ./backend/
RUN npm install --workspace=backend

COPY backend ./backend
RUN npm --workspace=backend run prisma:generate && npm --workspace=backend run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/backend/package.json ./backend/package.json
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/backend/prisma ./backend/prisma

WORKDIR /app/backend
RUN mkdir -p storage/reports
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- "http://localhost:${PORT:-4000}/api/health" || exit 1

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
