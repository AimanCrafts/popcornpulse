# syntax=docker/dockerfile:1.7
# ---- 1. Install workspace dependencies ------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/
RUN npm ci --no-audit --no-fund

# ---- 2. Build the React client --------------------------------------------
FROM deps AS client
COPY client ./client
RUN npm run build -w client

# ---- 3. Production dependencies for the API only ---------------------------
FROM node:22-alpine AS server-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/
RUN npm ci --omit=dev --workspace server --no-audit --no-fund

# ---- 4. Runtime image ------------------------------------------------------
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5000 \
    SERVE_CLIENT=true
WORKDIR /app
COPY --from=server-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node server/package.json ./server/package.json
COPY --chown=node:node server/src ./server/src
COPY --chown=node:node server/scripts ./server/scripts
COPY --chown=node:node server/seed ./server/seed
COPY --from=client --chown=node:node /app/client/dist ./client/dist
# Run as the unprivileged "node" user; the filesystem is not written to at runtime.
USER node
WORKDIR /app/server
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:5000/api/v1/health >/dev/null || exit 1
# Apply pending migrations (owner role), then start the API (least-privilege role).
CMD ["sh", "-c", "node scripts/migrate.js && exec node src/index.js"]
