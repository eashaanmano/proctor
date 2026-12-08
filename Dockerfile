# Proctor gateway + dashboard in one image. Node 22.13+ ships node:sqlite, so there are no native modules.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/demo/package.json packages/demo/
COPY packages/gateway/package.json packages/gateway/
COPY packages/bench/package.json packages/bench/
COPY apps/dashboard/package.json apps/dashboard/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S proctor && adduser -S proctor -G proctor
COPY --from=build --chown=proctor:proctor /app/node_modules ./node_modules
COPY --from=build --chown=proctor:proctor /app/packages ./packages
COPY --from=build --chown=proctor:proctor /app/apps/dashboard/dist ./apps/dashboard/dist
COPY --from=build --chown=proctor:proctor /app/policies ./policies
COPY --from=build --chown=proctor:proctor /app/deploy/proctor.docker.yaml ./proctor.config.yaml
USER proctor
EXPOSE 4100
VOLUME ["/app/.proctor"]
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:4100/api/health || exit 1
CMD ["node", "packages/gateway/dist/cli.js", "start", "--config", "proctor.config.yaml"]
