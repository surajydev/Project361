# syntax=docker/dockerfile:1
# -----------------------------------------------------------------------------
# Frontend image (React + Vite, served by unprivileged Nginx). Stages:
#   deps    - npm ci
#   test    - lint + Vitest (CI: docker build --target test)
#   build   - vite build -> /app/dist
#   runtime - static files on nginx-unprivileged, port 8080 (default target)
# -----------------------------------------------------------------------------
ARG NODE_IMAGE=node:22-alpine
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.28-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS test
COPY . .
RUN npm run lint && npm test

FROM deps AS build
# Leave empty to use same-origin "/api" (recommended, works behind the proxy).
ARG VITE_API_BASE_URL=
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
COPY . .
RUN npm run build

FROM ${NGINX_IMAGE} AS runtime
ARG APP_VERSION=1.0.0
ARG GIT_COMMIT=unknown
LABEL org.opencontainers.image.title="taskmgr-frontend" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_COMMIT}"
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
# Base image already runs as the unprivileged "nginx" user (uid 101).
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/healthz || exit 1
