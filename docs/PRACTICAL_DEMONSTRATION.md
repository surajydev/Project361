# Practical Demonstration Guide

End-to-end walkthrough for demonstrating **DevOps-Based Task Management System Using CI/CD, Docker, and AWS** (INT361) locally on Windows with Docker Desktop.

All commands assume PowerShell in the repository root (`d:\Project 361`), unless noted otherwise.

---

## 1. Pre-flight: local tests and build validation (no Docker required)

```powershell
# Backend: ESLint + unit tests (22 unit tests across 4 suites; integration suite skips when TEST_DB_HOST is unset)
cd backend
npm run lint
npm test

# Frontend: ESLint + Vitest (16 tests across 4 files) + Vite production build
cd ..\frontend
npm run lint
npm test
npm run build
cd ..
```

**Expected result:**
- Backend lint exits `0`; `node --test` reports `22` passing unit tests (and `1` skipped integration suite).
- Frontend lint exits `0`; Vitest reports `4` test files / `16` tests passed; `vite build` writes `frontend/dist/`.

---

## 2. Launch the application stack (Docker Compose)

Make sure **Docker Desktop** is running (*Engine running*). If `.env` does not exist yet:

```powershell
copy .env.example .env
# Open .env and replace the placeholder passwords for DB_PASSWORD, DB_ROOT_PASSWORD, and GRAFANA_ADMIN_PASSWORD
```

Build and start all four services (`mysql`, `backend`, `frontend`, `proxy`) and wait for all health checks to pass:

```powershell
docker compose up -d --build --wait
docker compose ps
```

**Expected result:**
- Named volume `taskmgr_db_data` and networks `taskmgr_app_net` + `taskmgr_data_net` (`internal: true`) are created.
- `mysql` passes `mysqladmin ping`, `backend` applies `CREATE TABLE IF NOT EXISTS tasks` and optionally seeds 5 demo tasks (`SEED_DEMO_DATA=true`), and `proxy` exposes the app on port `8080`.
- `docker compose ps` shows all services `healthy`.

Inspect logs if needed:

```powershell
docker compose logs --tail 30 backend
docker compose logs --tail 30 proxy
```

---

## 3. Run the automated end-to-end smoke test & MySQL integration tests

```powershell
# End-to-end HTTP smoke test through Nginx proxy (CRUD, search, stats, validation, 404, SPA fallback, /metrics blocked)
.\scripts\smoke-test.ps1
```

**Expected result:** All checks print `PASS` and exit with code `0` (including `GET /metrics` returning `404` through the public proxy).

To run the isolated MySQL integration test suite against a throwaway container on port `3307`:

```powershell
docker compose -f docker-compose.test.yml up -d --wait
cd backend
$env:TEST_DB_HOST='127.0.0.1'
$env:TEST_DB_PORT='3307'
$env:TEST_DB_USER='taskuser_test'
$env:TEST_DB_PASSWORD='test_only_password'
$env:TEST_DB_NAME='task_db_test'
npm run test:integration
cd ..
docker compose -f docker-compose.test.yml down
```

---

## 4. Walk through the Web UI

Open **<http://localhost:8080>** in your browser.

1. **Dashboard** (`#/`):
   - Verify live backend status pill, database connectivity (`Connected`), uptime, version, and environment.
   - Confirm task totals (**Total**, **Pending**, **In Progress**, **Completed**, **Overdue**) and both charts (**Status distribution** pie chart and **Priority breakdown** bar chart) match the database.
2. **Tasks** (`#/tasks`):
   - Click **New task**, fill in title (e.g. `Verify Compose deployment`), description, status, priority (`High`), and due date, then submit.
   - Search by title/description, filter by status/priority/overdue, change sort order, and open a task's detail drawer.
   - Change the task's status inline (or via edit) to `Completed`.
   - Delete a test task via the confirmation dialog.
   - Return to **Dashboard** (`#/`) and confirm counts and charts updated from MySQL.
3. **DevOps Status** (`#/devops`):
   - Inspect **Live endpoint checks** (`GET /api/health`, `GET /api/ready`, `GET /api/devops/status` with real HTTP status codes and latency in ms).
   - Inspect **Backend runtime** (Node version, container hostname, RSS/heap memory, uptime) and **Database** (`Connected`, engine, host, TLS status).
   - Inspect **Deployment metadata** (shows `No pipeline metadata` when started locally via Compose, or commit/build/tag when deployed by Jenkins).
   - Click **Send 12 requests** in **Load-balancing probe** to see `X-Served-By` container hostname distribution (3 backend replicas under Compose, including the live AWS deployment; scalable replicas under Swarm).

---

## 5. Verify database persistence across container recreation

```powershell
docker compose down              # removes containers & networks; keeps taskmgr_db_data volume
docker compose up -d --wait      # recreates containers attached to the same volume
```

Reload **<http://localhost:8080>** and verify all tasks created in step 4 are still present. You can also query MySQL directly:

```powershell
docker compose exec mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "SELECT id,title,status,priority,due_date FROM tasks"'
```

---

## 6. Monitoring with Prometheus and Grafana

Start the monitoring services alongside the app stack:

```powershell
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d --build --wait
```

Generate API traffic so graphs populate:

```powershell
1..100 | ForEach-Object { Invoke-WebRequest http://localhost:8080/api/tasks -UseBasicParsing | Out-Null }
1..15  | ForEach-Object { try { Invoke-WebRequest http://localhost:8080/api/tasks/999999 -UseBasicParsing } catch {} }
```

Check the monitoring UIs:
1. **Prometheus:** <http://localhost:9090> → **Status → Targets** (`taskmgr-backend`, `prometheus`, `node-exporter`, `cadvisor` should show `UP`) and **Alerts** (<http://localhost:9090/alerts>).
2. **Grafana:** <http://localhost:3001> → log in with `admin` and `GRAFANA_ADMIN_PASSWORD` from `.env` → open **DevOps Task Manager - Overview**.
3. Return to **DevOps Status** in the app UI (<http://localhost:8080/#/devops>): **Prometheus** and **Grafana** cards now show **Reachable**.

Optional alert demo:

```powershell
docker compose stop mysql     # wait ~1 min; DatabaseUnavailable alert fires in Prometheus & /api/ready returns 503
docker compose start mysql    # resolves automatically
```

---

## 7. Docker Swarm orchestration, scaling, rolling update, and rollback

```powershell
# Ensure images are built and port 8080 is free
docker compose build
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml down

# Initialise single-node Swarm, create secrets from .env, and deploy stack "taskmgr"
.\scripts\swarm-deploy.ps1
docker stack services taskmgr

# Scale backend from 2 to 4 replicas
docker service scale taskmgr_backend=4
docker service ps taskmgr_backend --filter desired-state=running
```

In the browser at <http://localhost:8080/#/devops>, click **Send 12 requests** under **Load-balancing probe** to observe responses distributed across 4 `X-Served-By` container hostnames.

Demonstrate rolling update and rollback:

```powershell
docker tag taskmgr-backend:local taskmgr-backend:v2
docker service update --image taskmgr-backend:v2 --env-add IMAGE_TAG=v2 taskmgr_backend
docker service ps taskmgr_backend

docker service rollback taskmgr_backend
```

Clean up Swarm mode when finished:

```powershell
.\scripts\swarm-deploy.ps1 -Remove
docker swarm leave --force
```

---

## 8. Jenkins CI/CD (local container)

```powershell
docker compose -f jenkins/docker-compose.yml up -d --build
docker compose -f jenkins/docker-compose.yml exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```

Open <http://localhost:8081>, configure credentials (`taskmgr-env-file` and optionally `dockerhub-credentials`), and run the pipeline defined in `Jenkinsfile`. See [docs/JENKINS_CICD.md](JENKINS_CICD.md) for separate build/deploy jobs and GitHub webhook/polling setup.

---

## 9. Verification checklist

| Area | Check | Command / Location |
|------|-------|--------------------|
| Backend unit tests & lint | ESLint + 22 unit tests pass | `cd backend; npm run lint; npm test` |
| Backend integration tests | Real CRUD + stats against `task_db_test` | `docker compose -f docker-compose.test.yml up -d --wait` + `npm run test:integration` |
| Frontend tests & build | ESLint + 16 Vitest tests + `vite build` | `cd frontend; npm run lint; npm test; npm run build` |
| Docker Compose startup | All 4 services `healthy` | `docker compose up -d --build --wait; docker compose ps` |
| Persistence | Tasks survive `down` → `up` | `docker compose down; docker compose up -d --wait` |
| Proxy & CRUD smoke test | End-to-end checks pass, `/metrics` returns 404 | `.\scripts\smoke-test.ps1` |
| Prometheus & Grafana | Targets UP, dashboard panels populated | `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d --build --wait` |
| Swarm scaling & LB | 4 backend replicas answer `X-Served-By` | `.\scripts\swarm-deploy.ps1` + `docker service scale taskmgr_backend=4` |
| Jenkins / Docker Hub / AWS | External services configured & tested | [docs/JENKINS_CICD.md](JENKINS_CICD.md), [docs/AWS_DEPLOYMENT.md](AWS_DEPLOYMENT.md) |

---

## Verification status

Last verified in this workspace on **2026-12-06**:

### Executed and passing in the local workspace
- **Backend lint (`cd backend; npm run lint`):** passed (0 errors).
- **Backend unit tests (`cd backend; npm test`):** passed — 22 unit tests across 4 suites (`health and infrastructure endpoints`, `behaviour when the database is unavailable`, `request validation`, `validator helpers`); 1 integration suite (`Task API integration (MySQL)`) skipped cleanly because `TEST_DB_HOST` was not set.
- **Frontend lint (`cd frontend; npm run lint`):** passed (0 errors).
- **Frontend tests (`cd frontend; npm test`):** passed — 4 test files, 16 Vitest tests (`api.test.js`, `format.test.js`, `TaskForm.test.jsx`, `TasksPage.test.jsx`).
- **Frontend production build (`cd frontend; npm run build`):** passed — Vite 8.4.1 built `frontend/dist/`.
- **Compose & configuration syntax validation:**
  - `docker compose config -q` (`docker-compose.yml`) — exited `0`.
  - `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml config -q` — exited `0`.
  - `docker compose -f docker-compose.test.yml config -q` — exited `0`.
  - `docker compose --env-file .env.aws.example -f docker-compose.aws.yml config -q` — exited `0`.
  - `docker compose -f jenkins/docker-compose.yml config -q` — exited `0`.
  - JSON validation passed for `monitoring/grafana/dashboards/taskmgr-overview.json`, `scripts/cloudwatch-agent-config.json`, and `scripts/aws/iam-policy-ec2-app.json`.

### Deployed and verified on AWS EC2 (2026-12-09)
- **Instance:** Amazon Linux 2023, t3.small, ap-south-1, 20 GB gp3, 2 GB swap; Docker 25, Compose v2.39.1 installed by `scripts/aws/ec2-user-data.sh`.
- **Stack:** `docker-compose.yml` + `docker-compose.monitoring.yml` built on the instance (MySQL container instead of RDS, images built locally instead of pulled from Docker Hub). App on port 80; Prometheus/Grafana bound to 127.0.0.1 (use an SSH tunnel).
- **Results:** all 8 services healthy; `scripts/smoke-test.ps1 -BaseUrl http://<ec2-ip>` — 16/16 checks passed; Prometheus targets `taskmgr-backend`, `node-exporter`, `cadvisor`, `prometheus` all UP; Grafana health 200.
- **Bug found and fixed during this run:** `monitoring/prometheus/alerts.yml` used the non-existent template function `humanizeBytes`, which stopped Prometheus from starting; replaced with `humanize1024` and validated with `promtool check rules`.

### Not executed in this session (require running Docker Desktop engine or external accounts)
- **Live Docker engine runs** (`docker build`, `docker compose up`, `scripts/smoke-test.ps1`, `docker-compose.test.yml` MySQL integration tests, Prometheus/Grafana runtime scraping, Swarm scaling, local Jenkins container): Docker Desktop's Linux engine (`dockerDesktopLinuxEngine` / `com.docker.service`) was stopped in this environment. Start Docker Desktop on Windows and run the steps in sections 2–8 above.
- **External services** (GitHub repository & webhook, Docker Hub image push, AWS EC2/RDS/S3/CloudWatch/SNS): require your own external credentials and cloud resources; configurations and runbooks are provided without creating cloud resources automatically.
