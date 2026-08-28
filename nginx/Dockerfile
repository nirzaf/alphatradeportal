ARG NGINX_BASE_IMAGE=nginx:1.27.4-alpine

FROM node:24.19.0-alpine AS apps-build

ARG VITE_API_URL=
ARG VITE_BASE_DOMAIN=localhost
ARG VITE_RELEASE_SHA=unknown
ARG VITE_APP_VERSION=unknown
ENV VITE_BASE_DOMAIN=${VITE_BASE_DOMAIN}
ENV VITE_RELEASE_SHA=${VITE_RELEASE_SHA}
ENV VITE_APP_VERSION=${VITE_APP_VERSION}
# Frontend packages use Better Auth's browser client, which keeps the
# optional better-sqlite3 package in the workspace dependency graph.  Make
# the Linux build resilient when its musl prebuild download is unavailable.
RUN apk add --no-cache libstdc++ \
    && corepack enable \
    && corepack prepare pnpm@12.0.0 --activate
WORKDIR /build

# Workspace manifests first for layer caching.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY auth-service/package.json auth-service/package.json
RUN apk add --no-cache --virtual .frontend-native-build-deps python3 make g++ \
    && npm_config_python=/usr/bin/python3 pnpm install --frozen-lockfile --filter alpha-trade-portal --filter alpha-trade-admin --filter alpha-trade-super-admin --filter @alphatrade/shared \
    && apk del .frontend-native-build-deps

COPY packages/shared/ packages/shared/
COPY buyers-frontend/ buyers-frontend/
COPY admin-frontend/ admin-frontend/
COPY super-admin-frontend/ super-admin-frontend/
RUN resolved_api_url="${VITE_API_URL:-/api}" \
    && case "$resolved_api_url" in /api|https://*/api|http://localhost*/api) ;; *) echo "Invalid frontend API URL: $resolved_api_url" >&2; exit 1 ;; esac \
    && VITE_API_URL="$resolved_api_url" pnpm --filter alpha-trade-portal run build \
    && VITE_API_URL="$resolved_api_url" pnpm --filter alpha-trade-admin run build \
    && VITE_API_URL="$resolved_api_url" pnpm --filter alpha-trade-super-admin run build \
    && grep -RqsF "$resolved_api_url" buyers-frontend/dist/assets \
    && grep -RqsF "$resolved_api_url" admin-frontend/dist/assets \
    && grep -RqsF "$resolved_api_url" super-admin-frontend/dist/assets

FROM ${NGINX_BASE_IMAGE}

ARG BASE_DOMAIN=localhost
COPY nginx/nginx.conf /tmp/default.conf
RUN sed "s/__BASE_DOMAIN__/${BASE_DOMAIN}/g" /tmp/default.conf > /etc/nginx/conf.d/default.conf && rm /tmp/default.conf
COPY nginx/snippets/ /etc/nginx/snippets/
COPY --from=apps-build /build/buyers-frontend/dist/ /usr/share/nginx/html/
COPY --from=apps-build /build/admin-frontend/dist/ /usr/share/nginx/admin/
COPY --from=apps-build /build/super-admin-frontend/dist/ /usr/share/nginx/super-admin/

EXPOSE 80 443
