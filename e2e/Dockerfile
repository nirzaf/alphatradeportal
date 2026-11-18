FROM node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1 AS node-runtime

FROM mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579

COPY --from=node-runtime /usr/local/ /usr/local/

RUN npm install --global --ignore-scripts corepack@0.36.0 \
  && corepack enable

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
