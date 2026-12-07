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
ARG VITE_API_BASE_URL
ARG VITE_ADMIN_URL
ARG VITE_STRIPE_PUB_KEY
ARG VITE_SENTRY_DSN
ARG VITE_APP_RELEASE
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_ADMIN_URL=$VITE_ADMIN_URL \
    VITE_STRIPE_PUB_KEY=$VITE_STRIPE_PUB_KEY \
    VITE_SENTRY_DSN=$VITE_SENTRY_DSN \
    VITE_APP_RELEASE=$VITE_APP_RELEASE

RUN pnpm --filter @hotel-booking/contracts build
RUN pnpm --filter @hotel-booking/web build

FROM nginx:1.27-alpine AS runner
COPY docker/nginx/spa.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
