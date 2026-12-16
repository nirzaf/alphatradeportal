FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS node-runtime

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS bun-runtime

FROM mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe

COPY --from=node-runtime /usr/local/ /usr/local/
COPY --from=bun-runtime /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx

WORKDIR /workspace

RUN apt-get update \
  && apt-get install --no-install-recommends --yes \
    postgresql-client \
  && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock bunfig.toml ./
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY auth-service/package.json auth-service/package.json

# The image already contains all test dependencies; skipping lifecycle scripts
# avoids rebuilding Better Auth's unused native SQLite peer during container
# startup while retaining the Playwright and PostgreSQL clients.
RUN bun install --frozen-lockfile --ignore-scripts

COPY . .

CMD ["bunx", "playwright", "test"]
