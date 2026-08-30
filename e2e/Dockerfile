FROM node:24.19.0-bookworm-slim AS node-runtime

FROM mcr.microsoft.com/playwright:v1.62.1-noble

COPY --from=node-runtime /usr/local/ /usr/local/

WORKDIR /workspace

RUN apt-get update \
  && apt-get install --no-install-recommends --yes \
    postgresql-client \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable \
    && corepack install --global pnpm@12.1.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY auth-service/package.json auth-service/package.json

# The image already contains all test dependencies; skipping lifecycle scripts
# avoids rebuilding Better Auth's unused native SQLite peer during container
# startup while retaining the Playwright and PostgreSQL clients.
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY . .

CMD ["pnpm", "exec", "playwright", "test"]
