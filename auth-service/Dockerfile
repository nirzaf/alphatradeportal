FROM node:24.19.0-alpine@sha256:d32cdf619f63fe0471182d08996dd516c6275bb5fd31ae06e55a570bd9e1ad43 AS build
WORKDIR /workspace
ENV pnpm_config_verify_deps_before_run=false
RUN apk add --no-cache libstdc++ \
    && corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY auth-service/package.json auth-service/package.json
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
# The auth service uses PostgreSQL.  Skip dependency lifecycle scripts so
# Better Auth's optional native SQLite peer cannot turn a production image
# build into an external Node-header download/build.
RUN pnpm install --frozen-lockfile --ignore-scripts --filter alpha-trade-auth-service...
COPY auth-service/ auth-service/
COPY packages/shared/ packages/shared/
RUN pnpm --filter alpha-trade-auth-service run build

FROM build AS migration
ENV NODE_ENV=development
ENV NODE_OPTIONS=--experimental-strip-types
WORKDIR /workspace/auth-service
CMD ["pnpm", "run", "auth:migrate"]

FROM node:24.19.0-alpine@sha256:d32cdf619f63fe0471182d08996dd516c6275bb5fd31ae06e55a570bd9e1ad43 AS runtime
WORKDIR /workspace
ENV NODE_ENV=production
ENV NODE_OPTIONS=--experimental-strip-types
ENV pnpm_config_verify_deps_before_run=false
RUN apk add --no-cache libstdc++ \
    && corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY auth-service/package.json auth-service/package.json
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter alpha-trade-auth-service...
COPY --from=build /workspace/auth-service/dist ./auth-service/dist
COPY --from=build /workspace/auth-service/assets ./auth-service/assets
COPY --from=build /workspace/packages/shared/src ./packages/shared/src
WORKDIR /workspace/auth-service
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
