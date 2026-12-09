# ContextCode production image: the API serves the built React app from the same origin.
#   docker build -t contextcode .
#   docker compose -f docker-compose.prod.yml up -d      (see docs/DEPLOYMENT.md)

# ── 1. Client build ───────────────────────────────────────
FROM node:22-bookworm-slim AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
RUN npm run build

# ── 2. Server dependencies + Prisma client ────────────────
FROM node:22-bookworm-slim AS server
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
COPY server/prisma ./prisma
COPY server/prisma.config.js ./
# `prisma generate` (postinstall) reads DATABASE_URL from prisma.config.js but never connects;
# a placeholder is enough at build time. The real URL is provided at runtime.
# The Prisma CLI (a dev dependency) is kept: the container applies migrations on start.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm ci --no-audit --no-fund
COPY server/src ./src
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate

# ── 3. Runtime ────────────────────────────────────────────
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=4000 \
    CLIENT_DIST_DIR=/app/client/dist
WORKDIR /app/server
COPY --from=server --chown=node:node /app/server ./
COPY --from=client --chown=node:node /app/client/dist /app/client/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
# Apply pending migrations (idempotent, additive), then start the API.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node src/index.js"]
