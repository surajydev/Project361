# DevOps Task Manager – Complete Demo & Viva Guide

This guide explains **everything** about the project: what each tool does, how a task travels from your click to
the database, how code goes from your laptop to AWS, how the system is monitored, and how to demonstrate it.
Each section ends with the questions an examiner is likely to ask and short answers.

> **Before a demo:** the EC2 instance is normally **stopped** to save cost. Start it first (section 17), wait ~2 minutes,
> then open the app. If the page says *"Backend API unreachable"*, the server is stopped or your IP changed.

---

## Contents
1. [The project in one minute](#1-the-project-in-one-minute)
2. [Addresses, logins and identifiers](#2-addresses-logins-and-identifiers)
3. [The big picture](#3-the-big-picture)
4. [Every tool: what it is and what it does here](#4-every-tool-what-it-is-and-what-it-does-here)
5. [The application: pages and features](#5-the-application-pages-and-features)
6. [How a task is created (and read, edited, deleted)](#6-how-a-task-is-created-and-read-edited-deleted)
7. [The database](#7-the-database)
8. [The backend API](#8-the-backend-api)
9. [Docker: images, containers, networks, volumes](#9-docker-images-containers-networks-volumes)
10. [Nginx reverse proxy](#10-nginx-reverse-proxy)
11. [Git, GitHub and the CI/CD pipeline (Jenkins)](#11-git-github-and-the-cicd-pipeline-jenkins)
12. [AWS: where and how it runs](#12-aws-where-and-how-it-runs)
13. [Monitoring: Prometheus and Grafana](#13-monitoring-prometheus-and-grafana)
14. [Monitoring: Amazon CloudWatch](#14-monitoring-amazon-cloudwatch)
15. [Docker Swarm (orchestration)](#15-docker-swarm-orchestration)
16. [Security measures](#16-security-measures)
17. [Testing](#17-testing)
18. [Operating it: start, stop, inspect](#18-operating-it-start-stop-inspect)
19. [A 10-minute demonstration script](#19-a-10-minute-demonstration-script)
20. [Troubleshooting during a demo](#20-troubleshooting-during-a-demo)
21. [Honest limitations (say these before you are asked)](#21-honest-limitations-say-these-before-you-are-asked)
22. [Viva questions and answers](#22-viva-questions-and-answers)
23. [Glossary](#23-glossary)

---

## 1. The project in one minute

**What to say first:**

> "This is a task management web application – create, edit, search, filter and track tasks with priorities and due
> dates – but the real focus is the DevOps workflow around it. The app is containerised with Docker and runs on an AWS
> EC2 server. Every time I push code to GitHub, a webhook triggers a Jenkins pipeline that runs 52 automated tests,
> builds Docker images tagged with the build number and commit, deploys them and verifies the deployment – a change is
> live in about 70 seconds without any manual step. The system is monitored with Prometheus and Grafana and with Amazon
> CloudWatch, which collects the logs, turns them into application metrics, and e-mails me when an alarm fires."

| Layer | Technology |
|---|---|
| Frontend | React 19 + Vite 8 (single-page application), Recharts for charts |
| Backend | Node.js 22 + Express 4 REST API |
| Database | MySQL 8.4 |
| Containers | Docker, Docker Compose, Docker Swarm (stack file) |
| Reverse proxy | Nginx 1.28 |
| Source control | Git + GitHub (`surajydev/Project361`) |
| CI/CD | Jenkins (declarative pipeline, GitHub webhook) |
| Cloud | AWS EC2, IAM, Elastic IP, Security Group, CloudWatch, SNS |
| Monitoring | Prometheus, Grafana, node-exporter, cAdvisor, CloudWatch |
| Testing | node:test, Vitest + Testing Library, ESLint, smoke test, Playwright browser test |

---

## 2. Addresses, logins and identifiers

| What | Value |
|---|---|
| Application | http://13.207.227.95 |
| Jenkins | http://13.207.227.95:8081 – user `admin`, password as you set it (read it on the server with `sudo cat /var/jenkins_home/taskmgr-setup/admin-password`) |
| Grafana | private – http://localhost:3001 through an SSH tunnel (section 18), user `admin`, password = `GRAFANA_ADMIN_PASSWORD` in `~/taskmgr/.env` on the server |
| Prometheus | private – http://localhost:9090 through the SSH tunnel |
| GitHub | https://github.com/surajydev/Project361 |
| AWS region | ap-south-1 (Mumbai) |
| EC2 instance | `taskmgr-devops`, `i-0fd0d6f01c46cf332`, c7i-flex.large (2 vCPU, 4 GB) |
| Elastic IP | 13.207.227.95 (`taskmgr-eip`) – stays the same when the instance is stopped/started |
| Security group | `taskmgr-sg` (`sg-0b15ef5661ae732dd`) |
| SSH key | `~/.ssh/taskmgr-key.pem` → `ssh -i ~/.ssh/taskmgr-key.pem ec2-user@13.207.227.95` |
| AWS CLI profile | `taskmgr` (IAM user `taskmgr-deployer`) |
| EC2 role | `taskmgr-ec2-role` (policy `CloudWatchAgentServerPolicy`) |
| CloudWatch | log group `/taskmgr/app`, dashboard `TaskMgr`, SNS topic `taskmgr-alerts` |

**Why ports are only open to your IP:** the security group allows ports 22 (SSH), 80 (app) and 8081 (Jenkins) only
from your current public IP (and port 8081 additionally from GitHub's webhook servers). If your internet connection
changes, your IP changes and the site stops loading until the rule is updated.

---

## 3. The big picture

### 3.1 What runs on the EC2 server

```
                         Internet (only your IP is allowed in)
                                     │  port 80
                                     ▼
┌───────────────────────── EC2 instance taskmgr-devops (Docker) ─────────────────────────┐
│                                                                                        │
│   proxy (Nginx) ── /api/* ──► backend (Node/Express :5000) ──► mysql (MySQL 8.4)      │
│        │                          │   ▲                          (volume db_data)      │
│        └── /* ──► frontend (React build on Nginx)                                     │
│                                   │   │ scrape /metrics every 15 s                     │
│                                   │   └── prometheus ──► grafana   (127.0.0.1 only)   │
│                                   │        node-exporter (host) · cAdvisor (containers)│
│                                   │                                                    │
│   jenkins (:8081) ── builds images & redeploys the stack through docker.sock          │
│                                                                                        │
│   Docker "awslogs" driver ──► CloudWatch Logs      CloudWatch agent ──► CloudWatch     │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

11 containers run on the server: `proxy`, `frontend`, **3 × `backend`** (load-balanced replicas), `mysql`, `prometheus`,
`grafana`, `node-exporter`, `cadvisor`, `jenkins`.

### 3.2 How code reaches the server

```
git push ─► GitHub ─webhook─► Jenkins ─► lint + 52 tests ─► build 3 images (tag build-sha)
        ─► docker compose up (redeploy) ─► verify (readiness, proxy, image tag) ─► live
```

### 3.3 How it is watched

```
App logs ─► CloudWatch Logs ─► metric filters ─► metrics ─► alarms ─► e-mail (SNS)
App /metrics + node-exporter + cAdvisor ─► Prometheus ─► Grafana dashboard + alert rules
Server memory/disk ─► CloudWatch agent ─► CloudWatch metrics ─► alarms
```

---

## 4. Every tool: what it is and what it does here

| Tool | What it is | What it does in this project | Where it is configured |
|---|---|---|---|
| **Git** | Version control | Tracks every change; each commit has an ID (SHA) that ends up in the image tag | the repository |
| **GitHub** | Hosted Git + webhooks | Stores the code; on every push it calls Jenkins' webhook | repo Settings → Webhooks |
| **Jenkins** | CI/CD server | Runs the pipeline: tests, builds, deploys, verifies – automatically on every push | `Jenkinsfile`, `jenkins/` |
| **Docker** | Container platform | Packages frontend, backend and proxy into images; runs every service as a container | `*/Dockerfile` |
| **Docker Compose** | Multi-container runner | Starts the whole stack with one command, wires networks and volumes, waits for health | `docker-compose*.yml` |
| **Docker Swarm** | Orchestrator | Stack file for running replicas with rolling updates, rollback and secrets on a cluster | `swarm/docker-stack.yml` |
| **Nginx** | Web server / reverse proxy | Single entry point; sends `/api` to the backend and everything else to the frontend; blocks `/metrics` | `nginx/nginx.conf` |
| **React + Vite** | UI library + build tool | The browser application (dashboard, tasks, DevOps page) | `frontend/` |
| **Node.js + Express** | JavaScript runtime + web framework | The REST API: validates input, talks to MySQL, exposes health and metrics | `backend/` |
| **MySQL** | Relational database | Stores the tasks permanently | container `mysql`, `database/init.sql` |
| **AWS EC2** | Virtual server | The machine everything runs on | instance `taskmgr-devops` |
| **AWS IAM** | Identity & permissions | Deployer user with a scoped policy; instance role so the server needs no keys | `scripts/aws/*.json` |
| **Elastic IP** | Static public IP | Keeps 13.207.227.95 across stop/start | EC2 console |
| **Security group** | Virtual firewall | Allows only your IP (and GitHub hooks on 8081) | `taskmgr-sg` |
| **CloudWatch** | AWS monitoring | Logs, metrics, alarms, dashboard | `monitoring/cloudwatch/`, `docker-compose.cloudwatch.yml` |
| **CloudWatch agent** | Process on the server | Sends memory, disk, swap metrics and the setup log | `scripts/cloudwatch-agent-config.json` |
| **SNS** | AWS notification service | E-mails you when a CloudWatch alarm changes state | topic `taskmgr-alerts` |
| **Prometheus** | Metrics database | Collects metrics every 15 s and evaluates 7 alert rules | `monitoring/prometheus/` |
| **Grafana** | Dashboards | Visualises Prometheus data (22 panels) | `monitoring/grafana/` |
| **node-exporter** | Exporter | Host CPU, memory, disk metrics for Prometheus | monitoring compose file |
| **cAdvisor** | Exporter | Per-container CPU/memory metrics for Prometheus | monitoring compose file |
| **ESLint** | Linter | Finds code errors and style problems; runs in the pipeline | `*/eslint.config.js` |
| **node:test / Vitest** | Test runners | Backend and frontend automated tests | `backend/tests/`, `frontend/src/test/` |
| **Playwright** | Browser automation | Drove a real browser to test the UI and capture screenshots | (used during verification) |

---

## 5. The application: pages and features

The app has three pages (left menu). The URL uses `#` routes (`#/`, `#/tasks`, `#/devops`) so a page refresh always works.

### 5.1 Dashboard (`#/`)
- **Health strip:** Backend *Healthy/Unreachable*, Database *Connected*, uptime, version · environment, last refresh.
- **Counters:** Total, Pending, In progress, Completed, **Overdue** (= due date in the past *and* not Completed).
- **Charts:** donut of tasks by status, bars of tasks by priority.
- **Recently created:** the 5 newest tasks.
- Refreshes automatically every 30 seconds and whenever a task changes.
- Data comes from `GET /api/dashboard/stats` (counts are calculated by SQL queries in MySQL).

### 5.2 Tasks (`#/tasks`)
- Table with title + description, status dropdown (change in place), priority badge, due date, edit ✏️, delete 🗑️.
- **Search** (title and description, as you type – debounced), **Status** filter, **Priority** filter,
  **Sort** (newest/oldest, due date, priority…), **Overdue only** checkbox, **Clear**.
- **Pagination:** 10 tasks per page.
- Filters are written into the URL (e.g. `#/tasks?status=Pending`), so they can be bookmarked.
- **New task** opens a form; **click a title** opens the detail view; **delete** asks for confirmation.
- Feedback: green toast messages, red validation messages, loading and empty states.

### 5.3 DevOps Status (`#/devops`)
- **Live endpoint checks** – the browser calls `/api/health`, `/api/ready`, `/api/devops/status` and shows HTTP code + time.
- **Backend runtime** – version, Node.js version, uptime, container ID, memory.
- **Database** – connected, engine, host, database name, TLS.
- **Deployment metadata** – image tag, Git commit, Jenkins build, deployed at/by, platform (all set by Jenkins).
- **Load-balancing probe** – sends 12 requests and shows which backend container answered (1 container with Compose;
  several with Swarm replicas).
- **Integrations** – Prometheus / Grafana / Jenkins are probed live (*Reachable*); CloudWatch shows *Configured* with
  links to the log group and alarms (CloudWatch has no health URL to probe).

### 5.4 Health indicator
The sidebar shows **API online / API unreachable**; the frontend calls `/api/health` every 15 seconds.

---

## 6. How a task is created (and read, edited, deleted)

### 6.1 Creating a task – step by step

```
1. You click "New task", fill the form, press "Create task"
       frontend/src/components/TaskForm.jsx
       → checks the title is not empty (instant red message if it is)

2. The browser sends:   POST /api/tasks
       { "title": "...", "description": "...", "status": "Pending",
         "priority": "High", "due_date": "2026-12-20" }
       frontend/src/api/client.js  (one fetch wrapper, base URL /api)

3. Nginx (proxy container) receives it on port 80 → forwards /api/* to backend:5000

4. Express middleware chain in the backend:
       request logger  → writes one JSON log line (later shipped to CloudWatch)
       metrics         → counts the request and times it (for Prometheus)
       rate limiter    → max 300 requests/minute per client, else HTTP 429
       body parser     → JSON, max 100 kB

5. Validation  backend/src/middleware/validator.js
       title: required, trimmed, 1–255 characters
       status: Pending | In Progress | Completed   (default Pending)
       priority: Low | Medium | High              (default Medium)
       due_date: a real calendar date YYYY-MM-DD, or empty
       unknown fields are ignored
       → any problem: HTTP 400 with the field and message

6. Route → controller → service
       backend/src/routes/tasks.js         router.post('/', validateCreateTask, create)
       backend/src/controllers/taskController.js
       backend/src/services/taskService.js createTask():
           INSERT INTO tasks (title, description, status, priority, due_date) VALUES (?, ?, ?, ?, ?)
           (? placeholders = parameterised query → no SQL injection)
       then SELECT the new row back by its id

7. MySQL assigns the id (AUTO_INCREMENT) and fills created_at / updated_at

8. Response: HTTP 201 Created, header Location: /api/tasks/<id>, body { success: true, task: {...} }

9. The frontend shows the toast "Task #n created", reloads the list and tells the dashboard to refresh.
```

### 6.2 The other operations

| Action in the UI | HTTP request | What the backend does | Success |
|---|---|---|---|
| Open the list / search / filter | `GET /api/tasks?search=&status=&priority=&overdue=&sort=&order=&page=&limit=` | Builds a parameterised `SELECT … WHERE … ORDER BY … LIMIT/OFFSET` plus a `COUNT(*)` for pagination | 200 |
| Open a task | `GET /api/tasks/:id` | `SELECT … WHERE id = ?` | 200 (404 if missing) |
| Edit a task | `PUT /api/tasks/:id` | Updates only the fields sent | 200 |
| Change status from the list | `PATCH /api/tasks/:id/status` | Updates the status only | 200 |
| Delete | `DELETE /api/tasks/:id` | `DELETE … WHERE id = ?` | 200 (then 404) |
| Dashboard numbers | `GET /api/dashboard/stats` | `COUNT` grouped by status and priority, overdue count, 5 newest | 200 |

List rules: `limit` 1–100 (the UI uses 10), `page` ≥ 1, `sort` one of `created_at, updated_at, due_date, priority,
status, title`. An id that is not a number → 400 before the database is touched.

### 6.3 Where the existing tasks came from
- **IDs 1–5:** demo tasks inserted automatically at the very first start, because the table was empty and
  `SEED_DEMO_DATA=true` (`backend/src/db/migrate.js`). It never seeds again once data exists.
- **IDs 8–13:** added through the API (`POST /api/tasks`) to give the charts and screenshots realistic data.
- **Missing IDs (6, 7, 14, 15, 16…):** the smoke test creates a temporary task on every run and deletes it at the end;
  MySQL never re-uses a deleted id.
- **Anything else:** created by you in the interface.

---

## 7. The database

| Item | Value |
|---|---|
| Engine | MySQL 8.4 (LTS), container `mysql`, image `mysql:8.4` |
| Database / user | `task_db` / `admin` (the live server's credentials are in `~/taskmgr/.env` and the Jenkins `taskmgr-env-file` credential, never in Git; the code's default user is `taskuser`) |
| Table | one table: `tasks` |
| Storage | Docker named volume `taskmgr_db_data` → data survives container restarts, redeploys and instance stop/start |
| Network | only on `data_net`, an **internal** Docker network – no port published, only the backend can reach it |
| Health check | `mysqladmin ping`; the backend starts only after MySQL is healthy |

### 7.1 Table structure
```sql
CREATE TABLE IF NOT EXISTS tasks (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    title       VARCHAR(255) NOT NULL,
    description TEXT NULL,
    status      ENUM('Pending','In Progress','Completed') NOT NULL DEFAULT 'Pending',
    priority    ENUM('Low','Medium','High') NOT NULL DEFAULT 'Medium',
    due_date    DATE NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_status (status), INDEX idx_priority (priority),
    INDEX idx_due_date (due_date), INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```
- **ENUM** columns make invalid statuses/priorities impossible at database level too.
- **Indexes** speed up filtering by status/priority, the overdue view (due_date) and sorting by date.
- **Who creates the table?** The backend, at start-up (`backend/src/db/migrate.js`): `CREATE TABLE IF NOT EXISTS`,
  protected by a MySQL lock (`GET_LOCK`) so several replicas can start at once. It never drops data.
- It retries every 5 seconds until MySQL is reachable. `database/init.sql` has the same schema for manual use / RDS.

### 7.2 Looking at the data live (on the server)
```bash
ssh -i ~/.ssh/taskmgr-key.pem ec2-user@13.207.227.95
cd ~/taskmgr
docker compose exec mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" \
  -e "SELECT id, title, status, priority, due_date FROM tasks ORDER BY id"'
```

### 7.3 Connection from the backend
`backend/src/config/db.js` uses a **mysql2 connection pool** (re-uses connections). Credentials come from environment
variables set by Docker Compose (`DB_HOST=mysql`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`). The hostname `mysql` is
resolved by Docker's internal DNS.

---

## 8. The backend API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | **Liveness** – is the process alive? (no DB check; used by the Docker health check) |
| GET | `/api/ready` | **Readiness** – can it reach MySQL? (503 if not; used by the pipeline's verify step) |
| GET | `/api/tasks` | List with search, filters, sort, pagination |
| GET | `/api/tasks/:id` | One task |
| POST | `/api/tasks` | Create |
| PUT | `/api/tasks/:id` | Update |
| PATCH | `/api/tasks/:id/status` | Change status |
| DELETE | `/api/tasks/:id` | Delete |
| GET | `/api/dashboard/stats` | Dashboard numbers |
| GET | `/api/devops/status` | Runtime, DB, deployment metadata, integration checks |
| GET | `/metrics` | Prometheus metrics – **internal only** (Nginx returns 404 publicly) |

**Response format:** success `{ "success": true, ... }`; error `{ "success": false, "error": "message", "details": [...] }`.
**Status codes used:** 200 OK, 201 Created, 400 invalid input, 404 not found, 429 rate limited, 503 database down,
500 anything unexpected (details only in the server log, never sent to the user).

**Code structure:** `routes/` (URLs) → `middleware/validator.js` (input rules) → `controllers/` (HTTP responses) →
`services/` (SQL) → `config/db.js` (pool). Errors go to one central `middleware/errorHandler.js`.

---

## 9. Docker: images, containers, networks, volumes

### 9.1 The three images we build
| Image | Built from | Stages | Runs as |
|---|---|---|---|
| `taskmgr-backend` | `backend/Dockerfile` | deps → **test** (lint + unit tests) → runtime (node:22-alpine) | user `node` |
| `taskmgr-frontend` | `frontend/Dockerfile` | deps → **test** (lint + Vitest) → build (Vite) → runtime (nginx-unprivileged) | uid 101 |
| `taskmgr-proxy` | `nginx/Dockerfile` | single stage + `nginx.conf` | uid 101 |

- **Multi-stage build:** build tools and test dependencies stay in earlier stages; the final image only has what is
  needed to run → smaller and safer.
- **Tests run inside the build:** `docker build --target test` – if a test fails, the image build fails.
- **Health checks** in each image: Docker restarts unhealthy containers; Compose uses them for start order.
- **Image tag** = `<Jenkins build number>-<7-char commit SHA>`, e.g. `3-7ccdb5d` → you always know which commit runs.

### 9.2 Compose files
| File | Contains |
|---|---|
| `docker-compose.yml` | the app: mysql, backend, frontend, proxy; networks; volume |
| `docker-compose.monitoring.yml` | Prometheus, Grafana, node-exporter, cAdvisor |
| `docker-compose.cloudwatch.yml` | switches the 4 app containers' logs to the CloudWatch `awslogs` driver |
| `docker-compose.test.yml` | a throw-away MySQL for local integration tests |
| `docker-compose.aws.yml` | alternative for EC2 + Amazon RDS (not used live) |
| `jenkins/docker-compose.yml` + `.ec2.yml` | Jenkins itself |

On the server the stack runs with all three main files:
```bash
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml -f docker-compose.cloudwatch.yml up -d --wait
```

### 9.3 Networks and volumes
- `app_net` – proxy, frontend, backend, Prometheus, Grafana.
- `data_net` – **internal** (no internet), only backend + MySQL.
- Volumes: `taskmgr_db_data` (MySQL), `taskmgr_prometheus_data`, `taskmgr_grafana_data`.
- **Start order:** mysql healthy → backend healthy → frontend healthy → proxy (`depends_on: condition: service_healthy`).

---

## 10. Nginx reverse proxy

- The **only** container reachable from outside (port 80 → container 8080; runs as non-root, so not port 80 inside).
- `/api/…` → `backend:5000`; everything else → `frontend:8080`; `/metrics` → **404** (kept private).
- Adds security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), hides the Nginx version,
  gzip compression, 1 MB request limit, timeouts.
- Uses Docker's DNS with re-resolution, so a recreated backend container (new IP) is found without restarting Nginx.
- **Why a separate proxy?** One public entry point and one origin → no CORS; same routing in Compose, Swarm and AWS;
  the frontend image stays a simple static file server.

---

## 11. Git, GitHub and the CI/CD pipeline (Jenkins)

### 11.1 Version control
- Repository: https://github.com/surajydev/Project361 (public), branch `main` is always deployable.
- Branch strategy (documented): `feature/<name>` → pull request → merge to `main`; `hotfix/<name>`; tags `v1.0.0`.
- Secrets never in Git: `.env`, keys and `node_modules` are in `.gitignore`; the repo was scanned before publishing.

### 11.2 Jenkins
- Runs as a container on the same EC2 server, port 8081, login required (anonymous access denied).
- It controls the server's Docker through `/var/run/docker.sock` to build images and redeploy.
- Job: **`taskmgr-pipeline`**, defined by the `Jenkinsfile` in the repository (pipeline as code).
- Credential **`taskmgr-env-file`** = the production `.env` (passwords) stored inside Jenkins, not in Git.
- Configured automatically at start by `jenkins/init.groovy.d/taskmgr-setup.groovy` (admin user, credential, job).

### 11.3 Triggers
- **GitHub webhook** → `http://13.207.227.95:8081/github-webhook/` → build starts within seconds of a push.
- **Poll SCM every 5 minutes** as a fallback (declared in the `Jenkinsfile`: `githubPush()` + `pollSCM('H/5 * * * *')`).
- Security group allows port 8081 from GitHub's published webhook IP ranges for this.

### 11.4 Pipeline stages
| # | Stage | What happens | If it fails |
|---|---|---|---|
| 1 | Checkout | get the commit; compute tag `<build>-<sha>` | stop |
| 2 | Backend (parallel) | `docker build --target test`: npm ci, ESLint, **25 unit tests** | stop, nothing deployed |
| 3 | Frontend (parallel) | same for frontend: ESLint, **16 Vitest tests** | stop |
| 4 | Integration tests | starts a throw-away MySQL, runs **11 API tests** against it, removes it | stop |
| 5 | Build images | backend, frontend, proxy with the tag | stop |
| 6 | Push to Docker Hub | optional (parameter `PUSH_IMAGES`, off) | skipped |
| 7 | Deploy | `docker compose up -d --no-build --remove-orphans --wait` with the `.env` credential | stop |
| 8 | Verify | `/api/ready` OK, proxy routes `/` and `/api`, running image tag = expected | stop |
| 9 | Record metadata | archives `deploy-metadata.json` | – |

**Real result (build #3):** push at 11:03:14 → webhook received the same second → build started 11:03:24 →
"Deployment verified successfully" at 11:04:33 → **live in ~70 seconds**, "Started by GitHub push by surajydev".

### 11.5 How to demonstrate CI/CD live
1. Make a tiny change (e.g. a line in `README.md`), then:
   ```bash
   git add . && git commit -m "demo change" && git push
   ```
2. Open Jenkins → `taskmgr-pipeline` → watch the new build appear within seconds and the stages turn green.
3. Open the app → **DevOps Status → Deployment metadata**: the image tag and Jenkins build number change.

### 11.6 Rollback
- If a stage fails, the running version is untouched (deploy happens only after all tests pass).
- On failure the pipeline prints container status, logs and the previously running image tag.
- To roll back: revert the commit and push (Jenkins redeploys the previous code), or redeploy an older tag.

---

## 12. AWS: where and how it runs

### 12.1 Resources
| Resource | Details | Why |
|---|---|---|
| EC2 instance | c7i-flex.large, Amazon Linux 2023, 30 GB encrypted gp3 disk, 2 GB swap, Mumbai (ap-south-1a) | runs Docker with all containers; Free-Tier-eligible type with 4 GB RAM |
| User data script | `scripts/aws/ec2-user-data.sh` installs Docker, Compose, Git, CloudWatch agent at first boot | repeatable server setup |
| Elastic IP | 13.207.227.95 | address doesn't change on stop/start |
| Security group | 22, 80 from your IP; 8081 from your IP + GitHub hook ranges; everything else denied | least exposure |
| IMDSv2 | required | protects the instance's credentials endpoint |

### 12.2 IAM – two identities
| Identity | Used by | Permissions |
|---|---|---|
| **IAM user `taskmgr-deployer`** (policy `TaskMgrDeployerPolicy`) | you / the AWS CLI on the laptop | launch only small instance types (t3.micro, t3.small, c7i-flex.large) only in Mumbai; stop/terminate only resources tagged `Project=taskmgr`; create only `taskmgr-*` roles that can only get `CloudWatchAgentServerPolicy`; CloudWatch, `/taskmgr/*` logs, `taskmgr-*` SNS topics |
| **IAM role `taskmgr-ec2-role`** | the EC2 server itself (Docker + CloudWatch agent) | AWS-managed `CloudWatchAgentServerPolicy` – send logs and metrics. **No access keys on the server**: temporary credentials come from IMDSv2 |

The original course user (`devops-int333-admin`) could not create roles or use CloudWatch Logs/SNS, so a dedicated
least-privilege user was created. Tested: launching a big `c5.4xlarge` and stopping another project's instance are
both **denied**.

### 12.3 Cost control
Free-Tier-eligible instance type; policy blocks bigger types; **instance stopped whenever not in use** (Elastic IP keeps
the address); 14-day log retention; no paid detailed monitoring.

---

## 13. Monitoring: Prometheus and Grafana

### 13.1 What is collected
| Source | Metrics |
|---|---|
| backend `/metrics` (prom-client) | `http_requests_total` (by method, route, status), `http_request_duration_seconds` (latency histogram), `db_query_duration_seconds`, `app_database_up`, `app_tasks` (tasks per status from MySQL), `app_info`, Node.js process metrics (CPU, memory, event-loop lag, GC) |
| node-exporter | host CPU, memory, disk, network |
| cAdvisor | CPU and memory per container |

Prometheus **scrapes** (pulls) every **15 seconds**. Routes are recorded as patterns (`/api/tasks/:id`), never raw IDs,
so the number of time series stays small.

### 13.2 Alert rules (Prometheus, 7)
BackendDown · DatabaseUnavailable · HighErrorRate (>5 % 5xx) · HighLatencyP95 (>1 s) · BackendHighMemory (>400 MB) ·
HostHighCpu (>85 %) · HostLowDiskSpace (<10 %). Visible in Prometheus → Alerts (no Alertmanager, so no notifications).

### 13.3 Grafana
Dashboard **"DevOps Task Manager – Overview"**, 22 panels, provisioned automatically from files
(`monitoring/grafana/`): service health, HTTP traffic, latency percentiles, DB query time, tasks by status, backend
memory/CPU, host CPU/memory/disk, container CPU/memory.

### 13.4 Why are Prometheus and Grafana not public?
They are bound to `127.0.0.1` on the server. You reach them through an SSH tunnel (section 18). This keeps them
private without needing their own authentication setup.

---

## 14. Monitoring: Amazon CloudWatch

### 14.1 Logs
- The 4 app containers (proxy, frontend, backend, mysql) send their logs through Docker's **`awslogs` driver** to the
  log group **`/taskmgr/app`** – one log stream per container, kept **14 days**.
- The backend writes **one JSON line per request**, e.g.
  `{"time":"…","level":"info","msg":"request","method":"PATCH","path":"/12/status","status":200,"durationMs":3.1}`
- The CloudWatch agent also ships the server's setup log to `/taskmgr/ec2/cloud-init` (7 days).

### 14.2 Metrics
| Namespace | Metrics | Source |
|---|---|---|
| `AWS/EC2` | CPUUtilization, Network, StatusCheckFailed | EC2 automatically (free, 5-minute) |
| `TaskMgr/EC2` | mem_used_percent, disk_used_percent, swap_used_percent | **CloudWatch agent** (EC2 cannot see inside the OS) |
| `TaskMgr/App` | HttpRequests, Http4xxErrors, Http5xxErrors, HttpLatencyMs | **metric filters** on the JSON logs |

Metric filters, e.g. `{ $.msg = "request" && $.status >= 500 }` → each matching log line adds 1 to `Http5xxErrors`;
`HttpLatencyMs` takes its value from `$.durationMs`.

### 14.3 Alarms (6) → e-mail
| Alarm | Fires when |
|---|---|
| `taskmgr-app-5xx-errors` | ≥ 5 server errors within 5 minutes |
| `taskmgr-app-slow-responses` | average response time > 1000 ms for 5 minutes |
| `taskmgr-ec2-high-cpu` | CPU > 80 % for 10 minutes |
| `taskmgr-ec2-high-memory` | memory > 85 % for 10 minutes |
| `taskmgr-ec2-low-disk` | disk > 85 % used |
| `taskmgr-ec2-status-check-failed` | instance or AWS system check fails |

All six notify the **SNS topic `taskmgr-alerts`**, which e-mails the subscribed address on ALARM **and** on recovery
(OK). The subscription works only after the recipient clicks the confirmation link AWS sends. The status-check alarm
treats missing data as "not breaching", so stopping the instance does not cause a false alarm.

### 14.4 Dashboard `TaskMgr`
CloudWatch → Dashboards → **TaskMgr**: alarm status; **application monitoring** (requests/min, 4xx/5xx errors/min,
response time with the alarm line, responses by status code, busiest/slowest endpoints, recent errors – the last three
are CloudWatch **Logs Insights** queries); **infrastructure** (CPU, memory/disk/swap, network). Definition and setup
script: `monitoring/cloudwatch/dashboard.json`, `monitoring/cloudwatch/setup-cloudwatch.sh`.

### 14.5 What monitoring watches (common question)
It monitors **the system, not one task**: whether the app is up, how many requests, how fast, how many errors, and the
server's resources. Tasks appear as **counts per status** (Grafana panel from `app_tasks`) and as **every action on a
task** in the logs – the task ID is in the path (e.g. `PATCH /12/status`), so you can see which task was touched,
when, the result and how long it took.

---

## 15. Docker Swarm (orchestration)

`swarm/docker-stack.yml` runs the same images on a Swarm cluster:
- **Replicas:** backend 2, frontend 2, proxy 2, MySQL 1 (a database is not replicated by Swarm).
- **Rolling update:** one replica at a time, `start-first` (new one healthy before the old stops), monitor 30 s,
  **automatic rollback** on failure. Manual: `docker service rollback taskmgr_backend`.
- **Secrets:** DB passwords as Docker secrets (files in `/run/secrets/…`), not environment variables.
- **Overlay networks** spanning nodes; **routing mesh** publishes port 8080 on every node; built-in load balancing.
- **Placement constraint:** MySQL pinned to a labelled node so its volume doesn't move.
- **Scaling:** `docker service scale taskmgr_backend=4`; the DevOps page's load-balancing probe then shows several containers.

**Where it runs:** the production site (port 80) uses **Docker Compose** on the main server, deployed by Jenkins.
The Swarm stack runs **live on a three-node cluster on AWS** – the main server is the manager, plus two t3.micro
workers – as stack `taskswarm` on **http://13.207.227.95:8080**, with its own database
([details](SWARM_ORCHESTRATION.md#3-multi-node-cluster-on-aws-ec2-live)).

**Demo (on the manager, e.g. via EC2 → Connect):**
```bash
docker node ls                                              # 3 nodes Ready, 1 Leader
docker stack ps taskswarm --filter desired-state=running    # copies spread over the nodes
docker service scale taskswarm_backend=4                    # scaling
docker kill $(docker ps -q --filter name=taskswarm_backend | head -1)   # self-healing
docker service ps taskswarm_backend                         # a replacement appears
docker service scale taskswarm_backend=2                    # back to normal
```
Load balancing: open http://13.207.227.95:8080/#/devops and press **Send 12 requests**.
Proven on the cluster: a worker was taken down and all 40 requests during the failure succeeded while Swarm moved
its copies to the other nodes; a broken image was rolled back automatically.

---

## 16. Security measures

| Area | Measure |
|---|---|
| Network | only the proxy is public; MySQL on an internal network; Prometheus/Grafana on 127.0.0.1; firewall limited to your IP |
| Containers | non-root users; no build tools in runtime images; health checks |
| Secrets | `.env` git-ignored, random passwords generated on the server (file mode 600); Jenkins credential store; Swarm secrets |
| Cloud | least-privilege deployer user with a cost guard; instance role instead of keys; IMDSv2; encrypted disk |
| Application | server-side validation of every input; parameterised SQL (no SQL injection); 300 req/min rate limit; errors don't leak internals; 100 kB JSON limit |
| HTTP | security headers; server version hidden; `/metrics` blocked publicly |
| Jenkins | login required; only the webhook endpoint is useful to GitHub |

---

## 17. Testing

| Level | Tool | Count | What it checks | Runs in pipeline |
|---|---|---|---|---|
| Backend unit/contract | node:test | 25 | health/metrics endpoints, behaviour when MySQL is down, validation, CloudWatch links | ✅ |
| Frontend | Vitest + Testing Library | 16 | form validation, list, URL filters, error state, create & delete flows, API client | ✅ |
| Integration | node:test + real MySQL | 11 | full CRUD, filters, search, sort, pagination, stats, 404s | ✅ (throw-away DB) |
| Lint | ESLint | 2 projects | code errors | ✅ |
| Deployment verification | `scripts/ci/verify-deployment.sh` | 3 | readiness, proxy routing, image tag | ✅ |
| Smoke test (end-to-end) | `scripts/smoke-test.ps1` | 16 | whole CRUD cycle through the public URL, validation, 404, `/metrics` blocked, UI, SPA fallback | manual |
| Browser UI | Playwright + Edge | 14 | dashboard charts, create/search/edit/status/delete, filters, DevOps page, mobile, no JS errors | manual |

Integration tests refuse to run unless the database name ends in `_test`, so they can never touch real data.
Run the smoke test from the laptop: `.\scripts\smoke-test.ps1 -BaseUrl http://13.207.227.95`

---

## 18. Operating it: start, stop, inspect

```bash
# --- on the laptop (Git Bash / PowerShell), AWS CLI profile "taskmgr" ---
aws ec2 start-instances --instance-ids i-0fd0d6f01c46cf332 --profile taskmgr   # start (~2 min until the app is ready)
aws ec2 stop-instances  --instance-ids i-0fd0d6f01c46cf332 --profile taskmgr   # stop (saves cost)
curl -4 https://checkip.amazonaws.com                                          # your current public IP

# --- SSH into the server ---
ssh -i ~/.ssh/taskmgr-key.pem ec2-user@13.207.227.95

# --- on the server ---
docker ps                                            # 11 containers (3 backend replicas) and their health
cd ~/taskmgr
C="docker compose -f docker-compose.yml -f docker-compose.monitoring.yml -f docker-compose.cloudwatch.yml"
$C ps                                                # status of the stack
docker logs --tail 20 taskmgr-jenkins-jenkins-1      # Jenkins log (app logs are in CloudWatch)
free -m ; df -h /                                    # memory and disk

# --- open Prometheus (9090) and Grafana (3001) privately through an SSH tunnel ---
ssh -i ~/.ssh/taskmgr-key.pem -N -L 9090:localhost:9090 -L 3001:localhost:3001 ec2-user@13.207.227.95
#   then open http://localhost:9090 and http://localhost:3001 in the browser
```
After a **start**, everything (app, monitoring, Jenkins, CloudWatch agent) comes back automatically
(`restart: unless-stopped`); the data is still there (Docker volumes on the EBS disk).

---

## 19. A 10-minute demonstration script

| Min | Show | Say |
|---|---|---|
| 0–1 | Architecture diagram (report Figure 1) | "React + Express + MySQL in Docker behind Nginx on EC2; Jenkins deploys; Prometheus/Grafana + CloudWatch monitor." |
| 1–3 | **App → Dashboard**, then **Tasks**: create a task with empty title (validation), then a real one with a past due date (Overdue badge), change status in the list, open detail, delete with confirmation | "Every action is a REST call through Nginx to Express, validated, then stored in MySQL with parameterised SQL." |
| 3–4 | **DevOps Status** page | "Real data: the image tag (e.g. `4-b865726` = Jenkins build 4, commit b865726) and build number were set by the last Jenkins deployment – they change with every push; Prometheus, Grafana, Jenkins are checked live; CloudWatch links to the console." |
| 4–6 | **Push a small change** → **Jenkins** stage view → back to DevOps page (new tag) | "The webhook started the pipeline; 52 tests ran; images were built and deployed automatically." *(or show build #3 "Started by GitHub push" if time is short)* |
| 6–8 | **CloudWatch → Dashboards → TaskMgr**; then **Alarms**; then **Log groups → /taskmgr/app → backend stream** | "Logs become metrics through metric filters; six alarms e-mail me through SNS; Logs Insights shows busiest endpoints and errors." |
| 8–9 | **Grafana** (through the tunnel) | "Prometheus scrapes the app's /metrics every 15 s – request rate, latency, tasks by status, host and container usage." |
| 9–10 | **EC2 console / IAM** (or report Figures 29–32) | "Least privilege: a dedicated deployer user with a cost guard, an instance role so the server has no keys, firewall limited to my IP." |

Tip: before the demo, start the instance, check your IP is allowed, run the smoke test, and open all tabs in advance
(app, Jenkins, CloudWatch dashboard, Grafana via tunnel).

---

## 20. Troubleshooting during a demo

| Symptom | Cause | Fix |
|---|---|---|
| Page doesn't load at all | instance stopped **or** your IP changed | start the instance; update the security group to your new IP |
| "Backend API unreachable" banner but page shows | page was open while the server stopped / is still starting | wait 1–2 min after start, click Retry |
| Database "Unknown"/503 | MySQL still starting | wait; `docker ps` should show `mysql (healthy)` |
| Jenkins build doesn't start after push | webhook blocked / Jenkins starting | Jenkins also polls every 5 min; or click "Build with Parameters" |
| CloudWatch "Last event time" looks old | console field is updated lazily | open the stream – the newest lines are there |
| No alarm e-mails | SNS subscription not confirmed | click "Confirm subscription" in the AWS e-mail |
| Grafana blank through tunnel | slow connection, big JS bundle | wait, or use `127.0.0.1` instead of `localhost` |

---

## 21. Honest limitations (say these before you are asked)
- **No login/authentication** – access is restricted only by the firewall; not for public use.
- **No HTTPS** – plain HTTP; next step is a domain with a TLS certificate.
- **Single production server and a MySQL container** – the live site has no high availability; RDS and moving the
  production deployment to the Swarm cluster are the next steps.
- **Swarm** runs on a small three-node cluster with one manager; a production cluster would have three managers
  (a single manager is a single point of control-plane failure).
- **Jenkins on the app server** with Docker socket access (root-equivalent) – a separate build agent is better.
- **Images built on the server**, not pushed to a registry (Docker Hub push exists but is disabled).
- **Prometheus alerts** have no Alertmanager notifications (CloudWatch alarms do e-mail).
- **Log paths** are relative to the Express router (`/api/tasks/1` logged as `/1`) – improvement: log `req.originalUrl`.

---

## 22. Viva questions and answers

### Project & DevOps basics
**What is DevOps?** A way of working that joins development and operations through automation, fast feedback and
shared responsibility. CALMS: Culture, Automation (Jenkins, scripts), Lean (small images, fast pipeline),
Measurement (Prometheus, Grafana, CloudWatch), Sharing (Git, docs).

**CI vs CD?** Continuous Integration: every change is automatically built and tested. Continuous Delivery: every
tested change is ready to deploy. Continuous Deployment: it is deployed automatically – which is what this project does.

**Walk me through what happens when I click "Create task".** Section 6.1: form validation → `POST /api/tasks` →
Nginx → Express (log, metrics, rate limit) → validator → service → parameterised `INSERT` → MySQL → 201 + task → toast.

**Where is the data stored and is it lost on restart?** MySQL in a container, data in the named volume
`taskmgr_db_data` on the EC2 disk; it survives container restarts, redeploys and stopping the instance.

### Docker
**Image vs container?** An image is a read-only template made of layers; a container is a running instance of it with
its own writable layer.

**Why multi-stage builds?** Build tools and test dependencies stay in earlier stages; the runtime image is small and
has a smaller attack surface. Tests run in a stage, so a failing test fails the build.

**How do containers talk to each other?** On user-defined networks, Docker's DNS resolves service names (`backend`,
`mysql`).

**Why is `depends_on` not enough?** It only orders starting; we use `condition: service_healthy` with health checks,
plus the backend retries the database connection.

**Liveness vs readiness?** `/api/health` = process alive (used by Docker; no DB so a DB outage doesn't kill the API);
`/api/ready` = can serve requests (DB reachable; used to verify deployments).

**Why non-root containers?** If the app is compromised the attacker is not root; Nginx therefore listens on 8080.

### Nginx
**Why a reverse proxy?** One public entry point, same-origin API (no CORS), path routing, security headers,
hides internal services, can load-balance replicas.

**Why is /metrics blocked?** Metrics reveal internals; only Prometheus on the internal network should read them.

### Jenkins / CI/CD
**What triggers the pipeline?** A GitHub webhook on every push to `main`; polling every 5 minutes is a fallback.

**What are the stages?** Checkout → backend & frontend lint + unit tests in parallel → MySQL integration tests →
build images → (optional push) → deploy → verify → record metadata.

**How are secrets handled?** The production `.env` is a Jenkins **secret-file credential** (`taskmgr-env-file`),
injected only into the deploy/verify steps with `withCredentials`; never in Git.

**Why tag images with build-sha instead of `latest`?** Tags are unique and traceable – you can tell exactly which
commit is running and roll back to a specific tag; `latest` is ambiguous.

**What if a test fails?** The stage exits non-zero, the pipeline stops, nothing is deployed, the old version keeps
running.

**How does Jenkins deploy into Docker?** It runs in a container with the host's Docker socket mounted, so the Docker
CLI inside Jenkins controls the server's Docker engine.

**Declarative vs scripted pipeline?** Declarative has a fixed structure (`pipeline`, `stages`, `post`, `when`) – easier
to read and validate; scripted is free-form Groovy.

### AWS
**Why EC2?** Full control of a Linux server to run Docker, Jenkins and monitoring together, within the Free Tier.

**Why an IAM role instead of access keys on the server?** Temporary, automatically rotated credentials from the
instance metadata service; nothing to leak from disk.

**What is least privilege here?** The deployer user can only do what the project needs: small instances in one region,
manage only tagged resources, create only `taskmgr-*` roles limited to the CloudWatch agent policy.

**What is an Elastic IP?** A static public IPv4 that stays attached when the instance is stopped and started.

**What is a security group?** A stateful virtual firewall; ours allows only the admin IP on 22/80/8081 plus GitHub
webhooks on 8081.

**How do you control cost?** Free-Tier instance type, policy blocks larger types, stop the instance when idle, short
log retention.

### Monitoring
**Prometheus vs CloudWatch?** Prometheus is open-source, runs beside the app and *pulls* detailed app metrics;
CloudWatch is AWS-managed, keeps logs and metrics even if the server dies, and integrates with alarms and SNS.

**Pull vs push?** Prometheus pulls (scrapes) `/metrics`; the CloudWatch agent and Docker's awslogs driver push to AWS.

**What does the CloudWatch agent add?** Memory, disk and swap metrics (EC2 only sees the virtual machine from outside)
and server log files.

**What is a metric filter?** A pattern on a log group that turns matching log lines into a metric (e.g. count of
`status >= 500`), which can then have an alarm.

**What are your alarms and what happens when one fires?** Six (section 14.3); SNS e-mails the subscribed address on
ALARM and on OK.

**What is Grafana's role?** Visualisation – dashboards over Prometheus data; provisioned from files so it is
reproducible.

**Which task is monitored?** None individually – the system is monitored; tasks appear as counts per status and as
each request in the logs (section 14.5).

### Database
**Why MySQL?** Reliable relational database with transactions, ENUMs and indexes; the data is structured.

**How is the schema created?** The backend runs `CREATE TABLE IF NOT EXISTS` at start-up under a MySQL lock; never
drops data. `database/init.sql` has the same for manual/RDS use.

**How do you prevent SQL injection?** Parameterised queries (`?` placeholders) with mysql2 plus input validation.

**Why indexes?** Faster filtering by status/priority, overdue view (due_date) and sorting by created date.

### Swarm
**Compose vs Swarm?** Compose runs on one host; Swarm is a cluster: replicas, self-healing, rolling updates, rollback,
secrets, overlay networks, routing mesh.

**Why isn't MySQL replicated in Swarm?** Several containers cannot safely write the same data directory; database
replication needs MySQL's own replication or a managed service like RDS Multi-AZ.

**What is start-first?** During an update the new replica starts and becomes healthy before the old one stops – no
downtime.

---

## 23. Glossary
| Term | Meaning |
|---|---|
| CI/CD | Continuous Integration / Continuous Delivery or Deployment |
| Pipeline | automated sequence of stages (test, build, deploy, verify) |
| Webhook | HTTP call GitHub sends to Jenkins when code is pushed |
| Image / container | template / running instance |
| Volume | persistent Docker storage outside the container |
| Reverse proxy | server that forwards client requests to internal services |
| Health check | command that tells Docker whether a container is healthy |
| Liveness / readiness | "process alive" / "able to serve requests" |
| Replica | one copy of a service in Swarm |
| Rolling update | replacing replicas one at a time |
| IAM role / instance profile | AWS identity a server uses to get temporary credentials |
| IMDSv2 | session-based metadata service from which the server gets its role credentials |
| Elastic IP | static public IP |
| Security group | AWS virtual firewall |
| Scrape | Prometheus pulling metrics from a `/metrics` endpoint |
| Metric filter | CloudWatch rule that turns log lines into metric values |
| Alarm | CloudWatch rule that changes state when a metric crosses a threshold |
| SNS | AWS notification service (e-mail, SMS, …) |
| Logs Insights | CloudWatch query language for searching and aggregating logs |
