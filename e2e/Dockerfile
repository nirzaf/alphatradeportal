FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS node-runtime

FROM mcr.microsoft.com/playwright:v1.62.1-noble@sha256:dcc5531e97840b9b5e794f2814476b21571c5124a3fca2267d73041f56e7580e

COPY --from=node-runtime /usr/local/ /usr/local/

WORKDIR /workspace

RUN apt-get update \
  && apt-get install --no-install-recommends --yes \
    postgresql-client \
  && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY auth-service/package.json auth-service/package.json

# The image already contains all test dependencies; skipping lifecycle scripts
# avoids rebuilding Better Auth's unused native SQLite peer during container
# startup while retaining the Playwright and PostgreSQL clients.
RUN corepack pnpm install --frozen-lockfile --ignore-scripts

COPY . .

CMD ["corepack", "pnpm", "exec", "playwright", "test"]
