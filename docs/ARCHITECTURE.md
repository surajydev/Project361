# Architecture

## 1. Runtime architecture (Docker Compose, local or one EC2 host)

```
                    Browser
                       │  http://localhost:8080
                       ▼
            ┌─────────────────────┐   app_net (bridge)
            │ proxy  (Nginx 1.28) │──────────────────────────────┐
            │ non-root, :8080     │                              │
            └───────┬─────────┬───┘                              │
        /api/*      │         │  /*                              │ scrape :5000/metrics
                    ▼         ▼                                  │
      ┌──────────────────┐  ┌──────────────────┐        ┌────────┴────────┐
      │ backend (Node 22)│  │ frontend (Nginx) │        │ prometheus      │──► grafana :3001
      │ Express REST API │  │ static React     │        │ node-exporter   │
      │ :5000  /metrics  │  │ build, :8080     │        │ cadvisor        │
      └────────┬─────────┘  └──────────────────┘        └─────────────────┘
               │ data_net (internal: no internet access)   (docker-compose.monitoring.yml)
               ▼
      ┌──────────────────┐
      │ mysql 8.4        │  named volume taskmgr_db_data
      └──────────────────┘
```

| Component | Image | Role | Published port |
|-----------|-------|------|----------------|
| proxy | `taskmgr-proxy` (nginx-unprivileged 1.28) | Single entry point; routes `/api/*` → backend, `/*` → frontend; blocks `/metrics` publicly | `${APP_PORT:-8080}` |
| frontend | `taskmgr-frontend` | Serves the Vite production build | none |
| backend | `taskmgr-backend` (node:22-alpine) | REST API, schema migration, Prometheus metrics | none (3 replicas, reached only through the proxy) |
| mysql | `mysql:8.4` (LTS) | Persistent task store | none |

## 2. Backend design

```
src/
  server.js            process lifecycle: listen, schema migration with retry, graceful shutdown
  app.js               Express app factory (used by server and tests)
  config/index.js      all configuration from environment variables (+ *_FILE secrets)
  config/db.js         mysql2 connection pool, connectivity check
  db/migrate.js        idempotent CREATE TABLE IF NOT EXISTS (+ optional demo seed), MySQL GET_LOCK
  routes/tasks.js      URL → validators → controller
  controllers/         HTTP concerns (status codes, response shape)
  services/            SQL (parameterised) and business logic
  middleware/          validation, metrics, request logging, central error handler
  utils/               JSON logger, HttpError, asyncHandler
```

Request flow: `requestLogger → metrics → rate limiter → validator → controller → service → mysql2 pool`.
Errors go to one central handler that maps validation errors to 400, missing tasks to 404, unreachable
database to 503 and everything else to a generic 500 (details only in server logs).

### API

| Method | Path | Purpose | Success | Errors |
|--------|------|---------|---------|--------|
| GET | `/api/health` | Liveness (no DB) – Docker HEALTHCHECK | 200 | – |
| GET | `/api/ready` | Readiness: DB reachable | 200 | 503 |
| GET | `/api/tasks` | List; `search,status,priority,overdue,sort,order,page,limit` | 200 | 400, 503 |
| GET | `/api/tasks/:id` | One task | 200 | 400, 404 |
| POST | `/api/tasks` | Create | 201 + `Location` | 400 |
| PUT | `/api/tasks/:id` | Update supplied fields | 200 | 400, 404 |
| PATCH | `/api/tasks/:id/status` | Change status | 200 | 400, 404 |
| DELETE | `/api/tasks/:id` | Delete | 200 | 400, 404 |
| GET | `/api/dashboard/stats` | Counts, distributions, recent tasks | 200 | 503 |
| GET | `/api/devops/status` | Runtime, DB, deployment metadata, integration reachability | 200 | – |
| GET | `/metrics` | Prometheus exposition format | 200 | – |

Response shape: `{ "success": true, ... }` or `{ "success": false, "error": "message", "details": [...] }`.

### Data model

`tasks(id, title VARCHAR(255), description TEXT, status ENUM(Pending|In Progress|Completed),
priority ENUM(Low|Medium|High), due_date DATE, created_at, updated_at)` with indexes on status,
priority, due_date and created_at. `DATE` values are returned as `YYYY-MM-DD` strings so due dates
never shift between time zones.

## 3. Frontend design

React 19 + Vite 8, no UI framework; a small design system in `src/styles.css` (tokens, buttons,
cards, badges, modal, toasts, responsive breakpoints at 1024px and 720px).

* `api/client.js` – one fetch wrapper; base URL `/api` (same origin), errors normalised to `ApiError`.
* Hash routing (`#/`, `#/tasks`, `#/tasks/12`, `#/tasks?status=Pending`, `#/devops`) so refresh works on any static server.
* `useBackendHealth` polls `/api/health` every 15 s for the sidebar indicator and offline banner.
* Pages: Dashboard (stats + charts), Tasks (CRUD, search, filters, sort, pagination), DevOps Status.
* After any change the Tasks page dispatches a `tasks:changed` event; the dashboard reloads on it.

## 4. Key decisions and trade-offs

| Decision | Why | Trade-off |
|----------|-----|-----------|
| Separate reverse proxy container | One public port; same routing in Compose, Swarm, EC2; frontend image stays a dumb static server | One more container |
| Same-origin `/api` instead of CORS | No CORS configuration, no build-time URLs, cookies-ready | API must be behind the same host (it is) |
| Schema migration in the backend (idempotent, locked) | Works for Compose, Swarm and RDS without init scripts; safe with many replicas | No versioned migration history (fine for one table; use a tool such as Knex/Flyway when the schema grows) |
| `/api/health` (liveness) vs `/api/ready` (readiness) | A DB outage should not make Docker kill healthy API containers | Readiness must be checked separately (CI does) |
| Tests inside Docker build stages | Jenkins agent needs only Docker; same Node version as production | Slightly slower first build (layer cache helps) |
| No bind mounts in `docker-compose.yml` | Works when Docker is driven by a Jenkins container through docker.sock | Config changes require an image rebuild |
| Hash routing | Refresh-safe without server rewrite rules | URLs contain `#` |
| No authentication | Out of scope for the course; **demo environment only** | Must not be exposed publicly without adding auth (see Known limitations) |

## 5. Environments

| Environment | File | Database | Orchestrator |
|-------------|------|----------|--------------|
| Developer laptop (hot reload) | `npm run dev` (backend + frontend) | any MySQL (e.g. test DB on :3307) | none |
| Local demo / Jenkins target | `docker-compose.yml` | MySQL container + named volume | Docker Compose |
| Monitoring add-on | `docker-compose.monitoring.yml` (with the above) | – | Docker Compose |
| Integration tests | `docker-compose.test.yml` or `scripts/ci/backend-integration-tests.sh` | throwaway `task_db_test` (tmpfs) | – |
| Orchestration demo | `swarm/docker-stack.yml` | MySQL service pinned to a labelled node | Docker Swarm |
| AWS | `docker-compose.aws.yml` on EC2 | Amazon RDS (private) | Docker Compose |
