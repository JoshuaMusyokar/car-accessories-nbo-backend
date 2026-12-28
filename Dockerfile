# syntax=docker/dockerfile:1

# ─── Build ──────────────────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS build
# Prisma checks for OpenSSL (slim images leave it out) when generating the client and running migrations.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# postinstall runs `prisma generate`, which needs a DATABASE_URL to load its config (not a live DB).
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ─── Runtime ────────────────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma
# Uploaded images; mounted as a named volume in docker-compose.yml.
RUN mkdir -p /app/uploads && chown node:node /app/uploads
ENV UPLOAD_DIR=/app/uploads
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Apply pending migrations, then exec node so it receives SIGTERM directly
# (graceful shutdown). Run with `init: true` to reap zombie processes.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/src/server.js"]
