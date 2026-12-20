# Build context must be the repository root.
# The SPA is built with Vite, then served as static files by nginx. The same build is what a
# static host (Vercel or any object/CDN host) serves in production.

FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/web/package.json ./apps/web/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/ui/package.json ./packages/ui/
RUN pnpm install --frozen-lockfile --filter @hotel-booking/web...

COPY tsconfig.base.json ./
COPY apps/web ./apps/web
COPY packages/api-client ./packages/api-client
COPY packages/contracts ./packages/contracts
COPY packages/ui ./packages/ui

# Vite inlines VITE_* at build time. Compose passes the local values; a static host sets its own.
# Sentry source-map upload identifiers are non-secret build args; SENTRY_AUTH_TOKEN is an optional
# BuildKit secret (`id=sentry_auth_token`), never an ARG or VITE_* variable, and upload is skipped
# when it is absent.
ARG VITE_API_BASE_URL
ARG VITE_ADMIN_URL
ARG VITE_STRIPE_PUB_KEY
ARG VITE_SENTRY_DSN
ARG VITE_APP_RELEASE
ARG SENTRY_ORG
ARG SENTRY_PROJECT
ARG SENTRY_PROJECT_WEB
ARG SENTRY_URL
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_ADMIN_URL=$VITE_ADMIN_URL \
    VITE_STRIPE_PUB_KEY=$VITE_STRIPE_PUB_KEY \
    VITE_SENTRY_DSN=$VITE_SENTRY_DSN \
    VITE_APP_RELEASE=$VITE_APP_RELEASE \
    SENTRY_ORG=$SENTRY_ORG \
    SENTRY_PROJECT=$SENTRY_PROJECT \
    SENTRY_PROJECT_WEB=$SENTRY_PROJECT_WEB \
    SENTRY_URL=$SENTRY_URL

RUN pnpm --filter @hotel-booking/contracts build
RUN --mount=type=secret,id=sentry_auth_token,required=false \
    if [ -s /run/secrets/sentry_auth_token ]; then \
      export SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token)"; \
    fi && \
    pnpm --filter @hotel-booking/web build && \
    find apps/web/dist -name '*.map' -delete

FROM nginx:1.27-alpine AS runner
COPY docker/nginx/spa.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
