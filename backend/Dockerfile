# syntax=docker/dockerfile:1
# -----------------------------------------------------------------------------
# Backend image (Express API). Stages:
#   deps    - production dependencies only
#   test    - dev deps + lint + unit tests (CI: docker build --target test)
#   runtime - small non-root production image (default target)
# -----------------------------------------------------------------------------
ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM ${NODE_IMAGE} AS test
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Lint and DB-free unit tests run during the build; a failure fails the build.
RUN npm run lint && npm run test:unit
# Integration tests need a database, so they run when the container starts:
#   docker run --rm --network <net> -e TEST_DB_HOST=... <image> (see Jenkinsfile)
CMD ["npm", "run", "test:integration"]

FROM ${NODE_IMAGE} AS runtime
ARG APP_VERSION=1.0.0
ARG GIT_COMMIT=unknown
LABEL org.opencontainers.image.title="taskmgr-backend" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_COMMIT}" \
      org.opencontainers.image.description="DevOps Task Management System REST API"
ENV NODE_ENV=production \
    PORT=5000
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
# The official image ships an unprivileged "node" user.
USER node
EXPOSE 5000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
CMD ["node", "src/server.js"]
