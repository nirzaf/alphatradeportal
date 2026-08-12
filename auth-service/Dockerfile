FROM node:22.14.0-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY assets ./assets
RUN npm run build

FROM build AS migration
ENV NODE_ENV=development
CMD ["npm", "run", "auth:migrate"]

FROM node:22.14.0-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/assets ./assets
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
