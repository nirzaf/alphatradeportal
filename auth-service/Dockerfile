FROM node:22.14.0-alpine AS build
WORKDIR /workspace
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY auth-service/package.json auth-service/package.json
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile --filter alpha-trade-auth-service...
COPY auth-service/ auth-service/
COPY packages/shared/ packages/shared/
RUN pnpm --filter alpha-trade-auth-service run build

FROM build AS migration
ENV NODE_ENV=development
ENV NODE_OPTIONS=--experimental-strip-types
WORKDIR /workspace/auth-service
CMD ["pnpm", "run", "auth:migrate"]

FROM node:22.14.0-alpine AS runtime
WORKDIR /workspace
ENV NODE_ENV=production
ENV NODE_OPTIONS=--experimental-strip-types
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY auth-service/package.json auth-service/package.json
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile --prod --filter alpha-trade-auth-service...
COPY --from=build /workspace/auth-service/dist ./auth-service/dist
COPY --from=build /workspace/auth-service/assets ./auth-service/assets
COPY --from=build /workspace/packages/shared/src ./packages/shared/src
WORKDIR /workspace/auth-service
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
