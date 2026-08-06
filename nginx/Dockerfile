ARG NGINX_BASE_IMAGE=nginx:1.27.4-alpine

FROM node:22.14.0-alpine AS frontend-build

ARG VITE_API_URL=
ENV VITE_API_URL=${VITE_API_URL}
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM ${NGINX_BASE_IMAGE}

COPY nginx/nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx/snippets/ /etc/nginx/snippets/
COPY --from=frontend-build /build/dist/ /usr/share/nginx/html/

EXPOSE 80 443
