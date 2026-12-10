# DevOps-Based Task Management System Using CI/CD, Docker, and AWS

INT361 – DevOps and Deployment project. A working task manager (React + Node.js/Express + MySQL) delivered
through a complete DevOps workflow: Git → Jenkins (test, build, tag, push, deploy, verify) → Docker images →
Docker Compose / Docker Swarm behind Nginx → AWS EC2 (+ RDS, S3) → Prometheus, Grafana and CloudWatch.

> **Quick start (Windows, Docker Desktop running):**
> ```powershell
> copy .env.example .env          # then open .env and replace the three change-me passwords
> docker compose up -d --build --wait
> start http://localhost:8080
> ```

---

## Contents
1. [Overview](#1-project-overview) · 2. [Problem](#2-problem-statement) · 3. [Objectives](#3-objectives) · 4. [Architecture](#4-architecture) · 5. [Stack](#5-technology-stack) · 6. [Structure](#6-project-folder-structure) · 7. [Prerequisites](#7-software-prerequisites) · 8. [Install](#8-local-installation) · 9. [Environment](#9-environment-variables) · 10. [Database](#10-database-initialisation) · 11. [Dev commands](#11-local-development-without-docker) · 12. [Compose](#12-docker-compose-commands) · 13. [Images](#13-docker-image-build-commands) · 14. [Jenkins](#14-jenkins-setup-and-pipeline) · 15. [GitHub](#15-github-repository-and-webhook) · 16. [Swarm](#16-docker-swarm) · 17. [AWS](#17-aws-deployment) · 18. [Prometheus/Grafana](#18-prometheus-and-grafana) · 19. [CloudWatch](#19-cloudwatch) · 20. [Troubleshooting](#20-troubleshooting) · 21. [Cleanup](#21-cleanup) · 22. [Limitations](#22-known-limitations)

Detailed guides: [Architecture](docs/ARCHITECTURE.md) · [Docker](docs/DOCKER_GUIDE.md) · [Jenkins CI/CD](docs/JENKINS_CICD.md) · [Swarm](docs/SWARM_ORCHESTRATION.md) · [Monitoring](docs/MONITORING.md) · [AWS](docs/AWS_DEPLOYMENT.md) · [**Demo & viva guide**](docs/DEMO_AND_VIVA_GUIDE.md) · [Practical demonstration](docs/PRACTICAL_DEMONSTRATION.md) · [Viva](docs/VIVA_QUESTIONS.md) · [Course outcomes](docs/COURSE_OUTCOME_MAPPING.md)

---

## 1. Project overview

* **Application:** dashboard with live statistics and charts, full task CRUD (title, description, status, priority, due date, timestamps), search, filters, sorting, pagination, and a **DevOps Status** page showing real backend/DB/deployment/monitoring information.
* **DevOps:** multi-stage non-root Docker images, Compose stack with health-checked startup and persistent volume, Jenkins pipeline with automated tests and commit-tagged images, Swarm stack with replicas/rolling updates/rollback, Nginx reverse proxy, Prometheus metrics + Grafana dashboard + alert rules, AWS EC2/RDS/S3/CloudWatch guides and configs.

## 2. Problem statement

Teams that deploy by hand ship slowly and break things: untested changes reach users, environments drift
("works on my machine"), nobody knows which version is running, and failures are noticed by users before
operators. The project shows how a small web application can instead be **built, tested, packaged, deployed,
scaled and monitored automatically and repeatably**.

## 3. Objectives

1. A genuinely functional task manager backed by MySQL.
2. Reproducible containers and a one-command local deployment.
3. CI/CD that tests every change and deploys only verified, traceable images.
4. Orchestration with replication, load balancing, rolling updates and rollback.
5. Cloud deployment on AWS following least privilege and cost control.
6. Observability: metrics, dashboards, logs and alerts.

## 4. Architecture

```
Browser ─► proxy (Nginx :8080) ─┬─ /api/* ─► backend (Express :5000) ─► mysql (8.4, volume)
                                ├─ /*     ─► frontend (static React, Nginx :8080)
                                └─ /metrics blocked ◄── Prometheus scrapes backend:5000 internally ─► Grafana
GitHub ─► Jenkins ─► docker build/test ─► Docker Hub ─► Compose / Swarm / EC2
```
Details, API table, data model and design trade-offs: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 5. Technology stack

| Layer | Technology (version) |
|-------|----------------------|
| Frontend | React 19, Vite 8, Recharts 3, lucide-react, plain CSS design system; Vitest + Testing Library |
| Backend | Node.js 22 (container) / ≥20, Express 4, mysql2 (pool), prom-client, express-rate-limit; `node:test` |
| Database | MySQL 8.4 LTS (container) or Amazon RDS for MySQL |
| Containers | Docker, Docker Compose v2, Docker Swarm, Nginx 1.28 (unprivileged) |
| CI/CD | Git, GitHub, Jenkins LTS (declarative pipeline), Docker Hub |
| Monitoring | Prometheus v3.5, Grafana 11.6, node-exporter v1.9, cAdvisor v0.49, Amazon CloudWatch |
| Cloud | AWS EC2, IAM, RDS, S3, CloudWatch, SNS |

Images are pinned to a major/minor line (not `latest`); see [Docker guide](docs/DOCKER_GUIDE.md#images) for digest pinning.

## 6. Project folder structure

```
.
├── backend/                 Express API
│   ├── src/ app.js server.js config/ db/ routes/ controllers/ services/ middleware/ utils/
│   ├── tests/               api.unit.test.js (no DB), api.integration.test.js (real MySQL)
│   ├── Dockerfile           deps → test → runtime (non-root, HEALTHCHECK)
│   └── eslint.config.js, package.json, package-lock.json, .env.example
├── frontend/                React SPA
│   ├── src/ api/ components/ hooks/ pages/ utils/ test/ styles.css App.jsx main.jsx
│   ├── nginx/default.conf   static file server config inside the image
│   └── Dockerfile           deps → test / build → runtime (nginx-unprivileged)
├── nginx/                   reverse proxy: nginx.conf (Compose), nginx.swarm.conf (Swarm), Dockerfile
├── database/init.sql        schema for manual/RDS use (the backend applies it automatically)
├── swarm/docker-stack.yml   Swarm stack (replicas, secrets, configs, rolling update/rollback)
├── monitoring/              prometheus.yml, alerts.yml, Grafana provisioning + dashboard (+ generator script)
├── jenkins/                 Jenkins image, compose file, plugins, separate-job Jenkinsfiles
├── scripts/                 ci/ (integration tests, deployment verification), swarm-deploy.ps1/.sh,
│                            backup-db.sh, cloudwatch-agent-config.json, aws/ (IAM policy, EC2 user data)
├── docs/                    guides listed above
├── docker-compose.yml               app stack (local / single host)
├── docker-compose.monitoring.yml    Prometheus, Grafana, exporters (used together with the above)
├── docker-compose.test.yml          throwaway MySQL for integration tests
├── docker-compose.aws.yml           EC2 + RDS + CloudWatch Logs variant
├── Jenkinsfile                      main CI/CD pipeline
└── .env.example, .env.aws.example, .gitignore
```

## 7. Software prerequisites

| Tool | Needed for | Check |
|------|-----------|-------|
| Docker Desktop (WSL2 backend) | everything | `docker version`, `docker compose version` |
| Git | source control | `git --version` |
| Node.js ≥ 20.19 (22 or 24 LTS) | only for running tests/dev servers outside Docker | `node -v` |
| AWS account + AWS CLI v2 | only for the AWS part | `aws --version` |

Hardware: ≈ 4 GB free RAM for app + monitoring; ≈ 3 GB disk for images.

## 8. Local installation

```powershell
git clone https://github.com/surajydev/Project361.git
cd Project361
copy .env.example .env                    # edit passwords (any strong values)
docker compose up -d --build --wait       # first build downloads base images, can take several minutes
docker compose ps                         # all services "healthy"
```
Open **<http://localhost:8080>**. Backend health: <http://localhost:8080/api/health> (through the proxy, which load-balances across the backend replicas).

## 9. Environment variables

`.env` (from `.env.example`, git-ignored) is read by Docker Compose:

| Variable | Default | Purpose |
|----------|---------|---------|
| `DB_PASSWORD`, `DB_ROOT_PASSWORD` | – (**required**) | MySQL app and root passwords; set **before** the first start |
| `DB_NAME`, `DB_USER` | `task_db`, `taskuser` | database / user |
| `SEED_DEMO_DATA` | `true` in example | insert 5 sample tasks once, only into an empty database |
| `APP_PORT` | `8080` | public port of the proxy |
| `BACKEND_REPLICAS` | `3` | number of backend containers behind the Nginx proxy |
| `BACKEND_IMAGE`, `FRONTEND_IMAGE`, `PROXY_IMAGE`, `IMAGE_TAG` | `taskmgr-*`, `local` | image names/tag (Jenkins overrides) |
| `GRAFANA_ADMIN_PASSWORD` | – (required for monitoring) | Grafana admin login |
| `JENKINS_PUBLIC_URL`, `AWS_REGION`, `CLOUDWATCH_LOG_GROUP` | empty | optional integrations shown on the DevOps page |

Backend-only variables (set by Compose): `DB_HOST`, `DB_PORT`, `DB_PASSWORD_FILE` (Docker secrets), `DB_SSL`, `DB_SSL_CA_FILE`,
`RATE_LIMIT_PER_MINUTE`, `CORS_ORIGIN` (only if the UI is served from another origin), `LOG_LEVEL`, deployment metadata
(`GIT_COMMIT`, `BUILD_NUMBER`, `DEPLOYED_AT`, ...) and monitoring URLs. See `backend/src/config/index.js`.

## 10. Database initialisation

The backend creates the `tasks` table at startup (`CREATE TABLE IF NOT EXISTS`, guarded by a MySQL lock so several
replicas can start together) and retries every 5 s until MySQL is reachable. It never drops or truncates data.
`database/init.sql` contains the same schema for manual initialisation (e.g. RDS). Inspect data:
```powershell
docker compose exec mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "SELECT id,title,status,priority,due_date FROM tasks"'
```

## 11. Local development (without Docker for the app code)

```powershell
docker compose -f docker-compose.test.yml up -d --wait     # a MySQL on 127.0.0.1:3307 (throwaway)
cd backend; copy .env.example .env                         # then set DB_PORT=3307, DB_USER=taskuser_test,
                                                           # DB_PASSWORD=test_only_password, DB_NAME=task_db_test
npm ci; npm run dev                                        # API on http://localhost:5000 (auto-reload)
cd ..\frontend; npm ci; npm run dev                        # UI on http://localhost:3000 (/api proxied to :5000)
```

Tests and lint:
```powershell
cd backend;  npm run lint; npm test                        # unit tests (integration suite reported as skipped)
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='3307'; $env:TEST_DB_USER='taskuser_test'; $env:TEST_DB_PASSWORD='test_only_password'
npm run test:integration                                   # CRUD tests against the isolated task_db_test
cd ..\frontend; npm run lint; npm test; npm run build
```
Integration tests refuse to run unless the database name ends in `_test`.

## 12. Docker Compose commands

```powershell
docker compose up -d --build --wait     # build and start, wait for health checks
docker compose ps                       # status / health
docker compose logs -f backend          # logs (also: proxy, frontend, mysql)
docker compose restart backend
docker compose down                     # stop; database volume is KEPT
docker compose down -v                  # stop and DELETE the database volume
```
More (persistence check, networking, troubleshooting): [docs/DOCKER_GUIDE.md](docs/DOCKER_GUIDE.md).

## 13. Docker image build commands

```powershell
docker build --target test -t taskmgr-backend-test backend       # lint + unit tests inside Docker
docker build --target test -t taskmgr-frontend-test frontend     # lint + Vitest inside Docker
$TAG = "1.0.0-$(git rev-parse --short HEAD)"
docker build -t taskmgr-backend:$TAG backend
docker build -t taskmgr-frontend:$TAG frontend
docker build -t taskmgr-proxy:$TAG nginx
$env:IMAGE_TAG=$TAG; docker compose up -d --no-build --wait
```

## 14. Jenkins setup and pipeline

```powershell
docker compose -f jenkins/docker-compose.yml up -d --build        # Jenkins on http://localhost:8081
docker compose -f jenkins/docker-compose.yml exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```
Add credentials `taskmgr-env-file` (secret file = your `.env`) and optionally `dockerhub-credentials`; create a
Pipeline job from SCM with script path `Jenkinsfile`. Stages: checkout → lint + unit tests (parallel) → integration
tests with throwaway MySQL → build images tagged `<build>-<sha>` → push (optional) → deploy → verify (readiness,
proxy routing, running tag) → archive `deploy-metadata.json`. Separate build/deploy jobs: `jenkins/jobs/`.
Full guide: [docs/JENKINS_CICD.md](docs/JENKINS_CICD.md).

## 15. GitHub repository and webhook

```powershell
git init -b main
git add .
git status                      # make sure .env is NOT listed (it is git-ignored)
git commit -m "Initial commit: DevOps task management system"
# create an empty repository on github.com (no README), then:
git remote add origin https://github.com/surajydev/Project361.git
git push -u origin main
```
**Branch strategy:** `main` is always deployable; work on `feature/<name>` branches, open a pull request, merge to
`main` → Jenkins builds and deploys `main`. Hotfixes: `hotfix/<name>` from `main`. Tags `v1.0.0` for releases.
**Webhook:** repo → Settings → Webhooks → `https://<public-jenkins>/github-webhook/` (Jenkins must be publicly
reachable — otherwise use the job's *Poll SCM* fallback). See [docs/JENKINS_CICD.md §6–7](docs/JENKINS_CICD.md#6-github-webhook).

**Current setup (AWS):** this repository's webhook calls Jenkins on the EC2 host (`http://<ec2-ip>:8081/github-webhook/`;
the security group allows port 8081 only from the admin IP and GitHub's published hook ranges). Every push to `main`
runs the `taskmgr-pipeline` job: lint → unit tests → MySQL integration tests → build images tagged `<build>-<sha>` →
deploy → verify. The triggers are declared in the `Jenkinsfile` (`githubPush()` plus `pollSCM` every 5 minutes as a
fallback). Jenkins setup on EC2: [jenkins/docker-compose.ec2.yml](jenkins/docker-compose.ec2.yml).

## 16. Docker Swarm

```powershell
docker compose build; docker compose down          # images ready, port 8080 free
.\scripts\swarm-deploy.ps1                         # single-node swarm on Docker Desktop
docker service scale taskmgr_backend=4
docker service update --image taskmgr-backend:v2 taskmgr_backend    # rolling update
docker service rollback taskmgr_backend
.\scripts\swarm-deploy.ps1 -Remove
```
Docker Desktop is a **single-node** swarm. On AWS the stack runs **live on a three-node Swarm** (the EC2 server as
manager plus two t3.micro workers) as stack `taskswarm` on port 8080, deployed with
[scripts/aws/swarm-ec2-deploy.sh](scripts/aws/swarm-ec2-deploy.sh); scaling, self-healing, node failure and automatic
rollback were verified there. Full guide: [docs/SWARM_ORCHESTRATION.md](docs/SWARM_ORCHESTRATION.md).

## 17. AWS deployment

EC2 (Amazon Linux 2023, Docker) with an IAM instance role, optional private RDS MySQL with TLS, S3 for verified
backups, CloudWatch logs/metrics/alarms. Nothing is created automatically. Step-by-step with security group rules,
RDS user grants, cost notes and a deletion checklist: [docs/AWS_DEPLOYMENT.md](docs/AWS_DEPLOYMENT.md).

## 18. Prometheus and Grafana

```powershell
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d --build --wait
```
Prometheus <http://localhost:9090> (Status → Targets), Grafana <http://localhost:3001> (`admin` / `GRAFANA_ADMIN_PASSWORD`),
dashboard **DevOps Task Manager - Overview**. Metrics reference and alert rules: [docs/MONITORING.md](docs/MONITORING.md).

## 19. CloudWatch

Default EC2 metrics vs CloudWatch-Agent metrics (memory, disk), container logs via the `awslogs` driver,
retention, alarms with SNS and missing-data behaviour: [docs/MONITORING.md §6](docs/MONITORING.md#6-amazon-cloudwatch-aws-deployment).

## 20. Troubleshooting

| Problem | Fix |
|---------|-----|
| `required variable DB_PASSWORD is missing` | `copy .env.example .env` and set passwords |
| Docker commands fail: `cannot find dockerDesktopLinuxEngine` | Start Docker Desktop and wait until it says *Engine running* |
| `port is already allocated` | Change `APP_PORT` in `.env` |
| Backend unhealthy, logs `ER_ACCESS_DENIED_ERROR` | `.env` password changed after the DB volume was created; restore it or `docker compose down -v` (deletes data) |
| UI banner "Backend API unreachable" / HTTP 502 | `docker compose ps`; `docker compose logs backend` |
| Dashboard "Database unavailable" | `docker compose ps mysql`; `docker compose logs mysql` |
| Slow/failed image pulls (`unexpected EOF`) | Network/Docker Hub rate limit: retry `docker compose pull`, `docker login` |
| Grafana panels empty | Prometheus targets UP? generate traffic; container panels need cAdvisor support on the platform |
| Jenkins cannot use Docker | see [docs/JENKINS_CICD.md §8](docs/JENKINS_CICD.md#8-logs-and-troubleshooting) |

## 21. Cleanup

```powershell
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml down     # keep data
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml down -v  # delete DB, Prometheus, Grafana data
docker compose -f jenkins/docker-compose.yml down -v                           # remove Jenkins and its data
docker image rm taskmgr-backend:local taskmgr-frontend:local taskmgr-proxy:local
docker swarm leave --force                                                     # if you tried Swarm
```
AWS: follow the deletion checklist in [docs/AWS_DEPLOYMENT.md §9](docs/AWS_DEPLOYMENT.md#9-cleanup-stop-all-charges).

## 22. Known limitations

* **No authentication/authorisation.** The app is meant for a controlled demonstration environment. Do not expose it publicly for longer than a demo; restrict access by IP/security group.
* **No HTTPS** in the provided configs (no fabricated certificates). Use an ALB + ACM or Let's Encrypt in a real deployment.
* **Single MySQL instance**; high availability would require RDS Multi-AZ or MySQL replication.
* **Swarm on Docker Desktop is single-node**; node failover is shown on the three-node AWS cluster, which has a single manager.
* **GitHub webhook** needs a publicly reachable Jenkins; on a laptop use Poll SCM or a tunnel.
* **No Alertmanager**: Prometheus alerts are visible in its UI but not sent anywhere.
* **cAdvisor/node-exporter on Docker Desktop** report the Docker Desktop VM, not Windows; container metrics may be incomplete on some Docker Desktop versions.
* **AWS, Docker Hub, GitHub and Jenkins integrations require your own accounts/credentials** and were not executed from this repository. What was verified locally is listed in [docs/PRACTICAL_DEMONSTRATION.md](docs/PRACTICAL_DEMONSTRATION.md#verification-status).
* Python (CO1) is not used by the application; see [docs/COURSE_OUTCOME_MAPPING.md](docs/COURSE_OUTCOME_MAPPING.md).
