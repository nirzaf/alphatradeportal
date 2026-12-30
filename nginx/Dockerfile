ARG NGINX_BASE_IMAGE=nginx:1.31.10-alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae

FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS bun-runtime

FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS apps-build

ARG PWA_SELF_DESTROY=false
ARG VITE_API_URL=
ARG VITE_BASE_DOMAIN=localhost
ARG VITE_RELEASE_SHA=unknown
ARG VITE_DEPLOYMENT_GENERATION=unknown
ARG VITE_APP_VERSION=unknown
ENV VITE_BASE_DOMAIN=${VITE_BASE_DOMAIN}
ENV VITE_RELEASE_SHA=${VITE_RELEASE_SHA}
ENV VITE_DEPLOYMENT_GENERATION=${VITE_DEPLOYMENT_GENERATION}
ENV VITE_APP_VERSION=${VITE_APP_VERSION}
# Frontend packages use Better Auth's browser client, which keeps the
# optional better-sqlite3 package in the workspace dependency graph.  The
# static build does not use SQLite, so skip dependency lifecycle scripts and
# avoid an unnecessary native download/build on the production host.
COPY --from=bun-runtime /usr/local/bin/bun /usr/local/bin/bun
RUN apk add --no-cache libstdc++ \
    && ln -s /usr/local/bin/bun /usr/local/bin/bunx
WORKDIR /build

# Workspace manifests first for layer caching.
COPY package.json bun.lock bunfig.toml ./
COPY tsconfig.json ./tsconfig.json
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY auth-service/package.json auth-service/package.json
RUN bun install --frozen-lockfile --ignore-scripts --filter alphatradeportal --filter alpha-trade-portal --filter alpha-trade-admin --filter alpha-trade-super-admin --filter @alphatrade/shared

COPY packages/shared/ packages/shared/
COPY buyers-frontend/ buyers-frontend/
COPY admin-frontend/ admin-frontend/
COPY super-admin-frontend/ super-admin-frontend/
# Admin typechecking includes the OTP helper regression, which imports this file.
COPY e2e/helpers.ts e2e/helpers.ts
RUN resolved_api_url="${VITE_API_URL:-/api}" \
    && case "$resolved_api_url" in /api|https://*/api|http://localhost*/api) ;; *) echo "Invalid frontend API URL: $resolved_api_url" >&2; exit 1 ;; esac \
    && VITE_API_URL="$resolved_api_url" bun --filter alpha-trade-portal build \
    && VITE_API_URL="$resolved_api_url" bun --filter alpha-trade-admin build \
    && VITE_API_URL="$resolved_api_url" bun --filter alpha-trade-super-admin build \
    && grep -RqsF "$resolved_api_url" buyers-frontend/dist/assets \
    && grep -RqsF "$resolved_api_url" admin-frontend/dist/assets \
    && grep -RqsF "$resolved_api_url" super-admin-frontend/dist/assets

FROM ${NGINX_BASE_IMAGE}

ARG BASE_DOMAIN=localhost
COPY nginx/nginx.conf /tmp/default.conf
RUN sed "s/__BASE_DOMAIN__/${BASE_DOMAIN}/g" /tmp/default.conf > /etc/nginx/conf.d/default.conf && rm /tmp/default.conf
COPY --chmod=755 nginx/19-trusted-ingress.sh /docker-entrypoint.d/19-trusted-ingress.sh
COPY nginx/snippets/ /etc/nginx/snippets/
COPY --from=apps-build /build/buyers-frontend/dist/ /usr/share/nginx/html/
COPY --from=apps-build /build/admin-frontend/dist/ /usr/share/nginx/admin/
COPY --from=apps-build /build/super-admin-frontend/dist/ /usr/share/nginx/super-admin/

EXPOSE 80 443
