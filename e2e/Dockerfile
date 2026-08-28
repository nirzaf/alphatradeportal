FROM node:24.19.0-bookworm-slim AS node-runtime

FROM mcr.microsoft.com/playwright:v1.62.1-noble

COPY --from=node-runtime /usr/local/ /usr/local/

WORKDIR /workspace

RUN apt-get update \
  && apt-get install --no-install-recommends --yes \
    g++ \
    make \
    postgresql-client \
    python3 \
  && rm -rf /var/lib/apt/lists/*

ENV PYTHON=/usr/bin/python3
RUN npm install --global pnpm@12.0.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY buyers-frontend/package.json buyers-frontend/package.json
COPY admin-frontend/package.json admin-frontend/package.json
COPY super-admin-frontend/package.json super-admin-frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY auth-service/package.json auth-service/package.json

RUN pnpm install --frozen-lockfile

COPY . .

CMD ["pnpm", "exec", "playwright", "test"]
