FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS bun-runtime

FROM node:26.13.0-alpine@sha256:c6ad9e9c1d80f6eb607c26b4b0a132ff7a2344fad1c78ea3baa2a7d4c8de6d94 AS build
WORKDIR /workspace
COPY --from=bun-runtime /usr/local/bin/bun /usr/local/bin/bun
RUN apk add --no-cache libstdc++ \
    && ln -s /usr/local/bin/bun /usr/local/bin/bunx
COPY package.json bun.lock bunfig.toml ./
COPY docs/openapi.json docs/openapi.json
COPY auth-service/package.json auth-service/package.json
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
# The auth service uses PostgreSQL.  Skip dependency lifecycle scripts so
# Better Auth's optional native SQLite peer cannot turn a production image
# build into an external Node-header download/build.
RUN bun install --frozen-lockfile --ignore-scripts --filter alpha-trade-auth-service
COPY auth-service/ auth-service/
COPY packages/shared/ packages/shared/
RUN bun --filter alpha-trade-auth-service build

FROM build AS migration
ENV NODE_ENV=development
ENV NODE_OPTIONS=--experimental-strip-types
WORKDIR /workspace/auth-service
CMD ["bun", "run", "auth:migrate"]

FROM node:26.13.0-alpine@sha256:c6ad9e9c1d80f6eb607c26b4b0a132ff7a2344fad1c78ea3baa2a7d4c8de6d94 AS runtime
WORKDIR /workspace
ENV NODE_ENV=production
ENV NODE_OPTIONS=--experimental-strip-types
COPY --from=bun-runtime /usr/local/bin/bun /usr/local/bin/bun
RUN apk add --no-cache libstdc++ \
    && ln -s /usr/local/bin/bun /usr/local/bin/bunx
COPY package.json bun.lock bunfig.toml ./
COPY docs/openapi.json docs/openapi.json
COPY auth-service/package.json auth-service/package.json
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --frozen-lockfile --production --ignore-scripts --filter alpha-trade-auth-service
COPY --from=build /workspace/auth-service/dist ./auth-service/dist
COPY --from=build --chmod=u=rwX,go=rX /workspace/auth-service/assets ./auth-service/assets
COPY --from=build --chmod=u=rwX,go=rX /workspace/packages/shared/src ./packages/shared/src
RUN chmod -R a+rX /workspace/auth-service/assets /workspace/packages/shared/src \
    && chmod a+x /workspace /workspace/auth-service /workspace/packages /workspace/packages/shared \
    && if [ ! -r /workspace/packages/shared/src/auth/phone.ts ] \
        || [ ! -x /workspace/packages/shared/src/auth ] \
        || [ ! -x /workspace/packages/shared/src ] \
        || [ ! -x /workspace/packages/shared ] \
        || [ ! -x /workspace/packages ]; then \
        echo "Auth runtime image is missing readable shared phone-module paths" >&2; \
        exit 1; \
    fi
WORKDIR /workspace/auth-service
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
