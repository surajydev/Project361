# Docker Guide

## Images

| Image | Dockerfile | Stages | Runs as | Health check |
|-------|-----------|--------|---------|--------------|
| `taskmgr-backend` | `backend/Dockerfile` | `deps` → `test` → `runtime` | `node` (uid 1000) | `GET /api/health` via Node `fetch` |
| `taskmgr-frontend` | `frontend/Dockerfile` | `deps` → `test` / `build` → `runtime` | `nginx` (uid 101) | `GET /healthz` |
| `taskmgr-proxy` | `nginx/Dockerfile` | single | `nginx` (uid 101) | `GET /nginx-health` |

* **Multi-stage**: build tools and dev dependencies never reach the runtime image.
* **`test` target**: `docker build --target test backend` runs `npm ci`, ESLint and unit tests; a failure fails the build. Jenkins uses this.
* **No secrets in images**: passwords come only from environment variables or Docker secrets at runtime.
* **Pinned base images**: `node:22-alpine`, `nginxinc/nginx-unprivileged:1.28-alpine`, `mysql:8.4`. Change them via the `NODE_IMAGE` / `NGINX_IMAGE` build args. For fully reproducible builds pin by digest, e.g. `node:22-alpine@sha256:...` (`docker buildx imagetools inspect node:22-alpine`).

## Common commands (run from the repository root)

```powershell
copy .env.example .env                     # then edit the passwords
docker compose up -d --build --wait        # build + start; waits until all health checks pass
docker compose ps                          # status and health of each service
docker compose logs -f backend             # follow backend logs (JSON lines)
docker compose logs --tail 50 proxy        # Nginx access log incl. upstream address
docker compose exec backend node -e "fetch('http://127.0.0.1:5000/api/ready').then(r=>r.text()).then(console.log)"
docker compose exec mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "SELECT id,title,status FROM tasks"'
docker compose restart backend             # restart one service
docker compose down                        # stop and remove containers (DATA IS KEPT in the volume)
docker compose down -v                     # ALSO deletes the database volume - irreversible
```

## Build and tag manually

```powershell
$TAG = "1.0.0-$(git rev-parse --short HEAD)"
docker build --target test   -t taskmgr-backend-test backend      # lint + unit tests
docker build --target runtime -t taskmgr-backend:$TAG  backend
docker build --target runtime -t taskmgr-frontend:$TAG frontend
docker build -t taskmgr-proxy:$TAG nginx
$env:IMAGE_TAG = $TAG; docker compose up -d --no-build --wait     # run exactly those images
```

### Tagging strategy

| Tag | Example | Use |
|-----|---------|-----|
| `<build>-<sha7>` | `14-a1b2c3d` | Immutable tag created by Jenkins; what gets deployed and rolled back to |
| `latest` | `latest` | Convenience only; never used by deployments |
| `local` | `local` | Default for `docker compose up --build` on a laptop |

Pushing to Docker Hub:

```powershell
docker login                                    # use an access token, not your password
docker tag taskmgr-backend:$TAG yourname/taskmgr-backend:$TAG
docker push yourname/taskmgr-backend:$TAG
```

## Networking

* `taskmgr_app_net` (bridge): proxy, frontend, backend (and monitoring). Containers reach each other by **service name** (`backend:5000`, `frontend:8080`) via Docker's embedded DNS (127.0.0.11).
* `taskmgr_data_net` (bridge, `internal: true`): backend and MySQL only. MySQL is not published and has no internet route.
* Only the proxy is published. The backend runs `BACKEND_REPLICAS` (default 3) containers with no host port; Nginx load-balances across them, and `docker compose exec backend ...` reaches one directly (used by the Jenkins verification).

## Persistence

MySQL data lives in the named volume `taskmgr_db_data`. Verify it survives recreation:

```powershell
docker compose down              # containers removed
docker compose up -d --wait      # new containers, same volume
# the tasks you created are still listed
docker volume inspect taskmgr_db_data
```

## Startup ordering without sleeps

1. `mysql` health check (`mysqladmin ping`) must pass → `backend` starts (`depends_on: condition: service_healthy`).
2. Even so, the backend never assumes the DB is ready: it starts listening immediately, retries the schema migration every 5 s, and `/api/ready` returns 503 until MySQL answers.
3. `proxy` starts after backend and frontend report healthy. `docker compose up --wait` returns only when every health check passes.

## Troubleshooting

| Symptom | Cause / fix |
|---------|-------------|
| `required variable DB_PASSWORD is missing` | `.env` missing – `copy .env.example .env` |
| `port is already allocated` on 8080 | Set `APP_PORT=8090` in `.env` |
| backend `unhealthy`, logs show `ER_ACCESS_DENIED_ERROR` | Password in `.env` changed after the volume was created. MySQL only reads `MYSQL_*` on first init. Either restore the old password or (destroys data) `docker compose down -v` |
| UI shows "reverse proxy could not reach the backend" (502) | `docker compose ps` – backend not running/healthy; check `docker compose logs backend` |
| Image pull `unexpected EOF` / timeouts | Network or Docker Hub rate limit; retry `docker compose pull`, or `docker login` |
| Changes to code not visible | Rebuild: `docker compose up -d --build` |
