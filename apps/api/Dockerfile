# Build context must be the repository root.
# The API depends on @hotel-booking/contracts, @hotel-booking/db, @hotel-booking/pricing and
# @hotel-booking/supplier-kit.
# The same image runs the HTTP API (`main.js`) and the background worker (`worker.js`).

FROM node:22-alpine AS deps
RUN corepack enable
WORKDIR /app

# Copy every workspace manifest the API (and the migration target) needs before installing, so the
# lockfile and the workspace links are resolved once and Docker can cache this layer.
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json ./apps/api/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/db/package.json ./packages/db/
COPY packages/pricing/package.json ./packages/pricing/
COPY packages/supplier-kit/package.json ./packages/supplier-kit/
RUN pnpm install --frozen-lockfile --filter @hotel-booking/api...

# One-shot migration image. It keeps the development dependencies because drizzle-kit is a
# devDependency of @hotel-booking/db. Run it before the API starts, never from the API entrypoint.
FROM deps AS migrate
COPY tsconfig.base.json ./
COPY packages/db ./packages/db
CMD ["pnpm", "--filter", "@hotel-booking/db", "db:migrate"]

FROM deps AS builder
COPY tsconfig.base.json ./
COPY apps/api ./apps/api
COPY packages/contracts ./packages/contracts
COPY packages/db ./packages/db
COPY packages/pricing ./packages/pricing
COPY packages/supplier-kit ./packages/supplier-kit

# Source-map upload settings are build-time inputs only. The auth token is an optional BuildKit
# secret (never an ARG/ENV, so it is not persisted in the image); without it the build skips upload.
ARG APP_RELEASE
ARG SENTRY_ORG
ARG SENTRY_PROJECT
ARG SENTRY_PROJECT_API
ARG SENTRY_URL
ENV APP_RELEASE=$APP_RELEASE \
    SENTRY_ORG=$SENTRY_ORG \
    SENTRY_PROJECT=$SENTRY_PROJECT \
    SENTRY_PROJECT_API=$SENTRY_PROJECT_API \
    SENTRY_URL=$SENTRY_URL

RUN pnpm --filter @hotel-booking/contracts build
RUN pnpm --filter @hotel-booking/pricing build
RUN pnpm --filter @hotel-booking/supplier-kit build
RUN pnpm --filter @hotel-booking/db build
RUN --mount=type=secret,id=sentry_auth_token,required=false \
    if [ -s /run/secrets/sentry_auth_token ]; then \
      export SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token)"; \
    fi && \
    pnpm --filter @hotel-booking/api build

FROM node:22-alpine AS runner
RUN apk upgrade --no-cache && apk add --no-cache openssl && corepack enable
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json ./apps/api/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/db/package.json ./packages/db/
COPY packages/pricing/package.json ./packages/pricing/
COPY packages/supplier-kit/package.json ./packages/supplier-kit/
RUN pnpm install --frozen-lockfile --prod --filter @hotel-booking/api... && \
  rm -rf /root/.cache/node /root/.local/share/pnpm \
    /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/pnpm /usr/local/bin/pnpx /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/packages/db/dist ./packages/db/dist
COPY --from=builder /app/packages/pricing/dist ./packages/pricing/dist
COPY --from=builder /app/packages/supplier-kit/dist ./packages/supplier-kit/dist

# Source maps are uploaded during the build (when configured) and must never ship in the runtime
# image. The JS keeps its debug IDs so uploaded maps can resolve stack traces.
RUN find /app/apps/api/dist -name '*.map' -delete

WORKDIR /app/apps/api
ENV NODE_ENV=production
EXPOSE 5001

# Run as the unprivileged user that ships with the base image. The API writes nothing to disk
# (logs go to stdout and uploads stay in memory), so the container also works with
# `docker run --read-only --tmpfs /tmp`.
USER node

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:' + (process.env.PORT || 5001) + '/health/live', (r) => process.exit(r.statusCode === 200 ? 0 : 1))"

CMD ["node", "dist/apps/api/src/main.js"]
