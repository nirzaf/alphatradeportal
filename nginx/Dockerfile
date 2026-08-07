ARG NGINX_BASE_IMAGE=nginx:1.27.4-alpine

FROM node:22.14.0-alpine AS apps-build

ARG VITE_API_URL=
ARG VITE_BASE_DOMAIN=localhost
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_BASE_DOMAIN=${VITE_BASE_DOMAIN}
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /build

# Workspace manifests first for layer caching.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY auth-service/package.json auth-service/package.json
RUN pnpm install --frozen-lockfile --filter alpha-trade-portal --filter alpha-trade-admin --filter alpha-trade-super-admin --filter @alphatrade/shared

COPY packages/shared/ packages/shared/
COPY buyers-frontend/ buyers-frontend/
COPY admin-frontend/ admin-frontend/
COPY super-admin-frontend/ super-admin-frontend/
RUN pnpm --filter alpha-trade-portal run build && pnpm --filter alpha-trade-admin run build && pnpm --filter alpha-trade-super-admin run build

FROM ${NGINX_BASE_IMAGE}

ARG BASE_DOMAIN=localhost
COPY nginx/nginx.conf /tmp/default.conf
RUN sed "s/__BASE_DOMAIN__/${BASE_DOMAIN}/g" /tmp/default.conf > /etc/nginx/conf.d/default.conf && rm /tmp/default.conf
COPY nginx/snippets/ /etc/nginx/snippets/
COPY --from=apps-build /build/buyers-frontend/dist/ /usr/share/nginx/html/
COPY --from=apps-build /build/admin-frontend/dist/ /usr/share/nginx/admin/
COPY --from=apps-build /build/super-admin-frontend/dist/ /usr/share/nginx/super-admin/

EXPOSE 80 443
