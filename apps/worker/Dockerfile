# OverB2B Worker (BullMQ + Nodemailer + ImapFlow + Warmup Engine — Production & Dokploy)
FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
COPY vendor ./vendor
COPY packages/core/package.json ./packages/core/
COPY apps/worker/package.json ./apps/worker/
COPY apps/web/package.json ./apps/web/
RUN npm ci --no-audit --no-fund

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.base.json ./
COPY packages/core ./packages/core
COPY apps/worker ./apps/worker

RUN npm --workspace=@overb2b/core run build && npm --workspace=@overb2b/worker run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV WORKER_PORT=4000

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 worker

COPY --from=deps --chown=worker:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=worker:nodejs /app/package.json ./package.json
COPY --from=builder --chown=worker:nodejs /app/packages/core/package.json ./packages/core/package.json
COPY --from=builder --chown=worker:nodejs /app/packages/core/dist ./packages/core/dist
COPY --from=builder --chown=worker:nodejs /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=builder --chown=worker:nodejs /app/apps/worker/dist ./apps/worker/dist

USER worker
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1

CMD ["node", "apps/worker/dist/index.js"]
