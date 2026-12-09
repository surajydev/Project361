# Viva Preparation

## A. Project overview

**Q: What does the project do?**
A task management web app (React + Express + MySQL) used as a vehicle to demonstrate a full DevOps lifecycle:
source control, automated testing, container images, CI/CD with Jenkins, orchestration with Swarm, a reverse proxy,
cloud deployment on AWS, and monitoring with Prometheus/Grafana/CloudWatch.

**Q: Walk through a request.**
Browser → Nginx proxy (:8080) → `/api/tasks` → backend container → validator → controller → service →
parameterised SQL through the mysql2 pool → MySQL → JSON response. Metrics middleware records the count and
latency; the request logger writes a JSON log line.

**Q: Why a separate proxy instead of serving the UI from Express?**
One public entry point, the UI and API can scale/deploy independently, same-origin requests (no CORS),
and the proxy layer is where TLS, rate limiting or caching would be added.

## B. DevOps concepts

**Q: What is DevOps / CALMS?** Culture, Automation, Lean, Measurement, Sharing. Here: automation = Jenkins + scripts;
measurement = metrics/alerts; sharing = docs and runbooks; lean = small images, fast pipeline feedback.

**Q: CI vs continuous delivery vs continuous deployment?** CI: every change is built and tested automatically.
Delivery: every passing build produces a deployable artifact (our tagged images). Deployment: it is also deployed
automatically (our pipeline deploys to the Compose environment when `DEPLOY=true`).

**Q: Where does the SDLC/Agile show up?** Feature branches and small commits; each commit is tested and traceable
to an image tag; the app itself is a Kanban-style backlog (Pending → In Progress → Completed, priorities, due dates).

**Q: Why tag images with `<build>-<sha>` instead of `latest`?** Immutable and traceable: you can tell exactly which
commit is running (shown on the DevOps page), and rollback means redeploying a known tag. `latest` changes meaning over time.

## C. Docker

**Q: Image vs container?** Image = read-only layered template; container = a running instance with a writable layer.

**Q: Why multi-stage builds?** Build tools and dev dependencies stay in earlier stages; the runtime image contains only
production deps and source (smaller, fewer vulnerabilities). Our `test` stage also runs lint and tests during the build.

**Q: Why non-root?** If the process is compromised, the attacker is not root inside the container. Nginx listens on 8080
because non-root processes conventionally avoid ports < 1024.

**Q: How do containers find each other?** Docker's embedded DNS resolves service names (`backend`, `mysql`) on a user-defined network.

**Q: How is data persisted?** Named volume `taskmgr_db_data` mounted at `/var/lib/mysql`; it survives `docker compose down`
(only `down -v` deletes it).

**Q: `depends_on` is not enough — why?** It only orders container *start*. We use `condition: service_healthy` (MySQL ping)
**and** the backend retries migrations and exposes `/api/ready` so it never assumes the DB is ready.

**Q: Liveness vs readiness?** `/api/health` = process alive (used by Docker HEALTHCHECK; no DB, so a DB outage doesn't
restart healthy API containers). `/api/ready` = can serve traffic (DB reachable); used by CI verification.

**Q: Why is MySQL on an `internal` network?** It has no route to/from outside; only the backend can reach it.

## D. Jenkins

**Q: Stages of your pipeline?** Checkout → (parallel) backend & frontend lint + unit tests → backend integration tests
with a throwaway MySQL → build images → push (conditional) → deploy → verify → archive metadata.

**Q: Declarative vs scripted pipeline?** Declarative has a fixed structure (`pipeline/stages/steps`, `when`, `post`), easier
to read and validate; scripted is plain Groovy, more flexible. We use declarative with small `script {}` blocks.

**Q: How are secrets handled?** Jenkins credentials (`taskmgr-env-file` secret file, `dockerhub-credentials` token) bound
with `withCredentials`; masked in logs; nothing in Git.

**Q: How does Jenkins deploy to Docker?** Jenkins runs in a container with the host's Docker socket mounted, so it
controls the same daemon. Because `localhost` in Jenkins is not the host, verification runs inside the app containers.

**Q: How do separate jobs share the version?** The build job triggers the deploy job with parameter `BACKEND_TAG = <build>-<sha>`.

**Q: What happens when a test fails?** The `docker build --target test` command exits non-zero → stage fails → later
stages (build/push/deploy) are skipped → build marked FAILED. Nothing is deployed.

**Q: Webhook vs polling?** Webhook: GitHub pushes an event immediately (needs a public Jenkins URL). Polling: Jenkins asks Git periodically (works behind NAT, adds delay).

## E. Swarm and Nginx

**Q: Compose vs Swarm?** Compose = one host; Swarm = cluster with services, replicas, self-healing, rolling updates,
overlay networks, secrets and built-in load balancing.

**Q: How does load balancing work in Swarm?** Service VIP + IPVS distributes connections to healthy replicas; the routing
mesh accepts traffic on the published port on every node. Our Nginx re-resolves `backend` per request.

**Q: Rolling update settings?** `parallelism: 1`, `order: start-first` (new replica healthy before the old stops),
`monitor: 30s`, `failure_action: rollback`.

**Q: Why not replicate MySQL in Swarm?** A MySQL data directory cannot be shared by multiple writers; replication needs
MySQL-level replication (or RDS). We pin one replica to the node holding its volume.

**Q: Can you demonstrate multi-node on Docker Desktop?** No — Docker Desktop is one engine, so it's a single-node swarm.
Everything except cross-node scheduling/failover can be shown; multi-node needs several Linux hosts (e.g. EC2).

## F. AWS

**Q: Why an IAM role instead of access keys on EC2?** Temporary, automatically rotated credentials; nothing to leak from disk.

**Q: How is RDS protected?** No public access; security group allows 3306 only from the EC2 security group; TLS required.

**Q: What do you get from CloudWatch without the agent?** CPU, network, disk ops, status checks. Memory and filesystem
usage require the CloudWatch agent.

**Q: How do you control cost?** Smallest instance types, single-AZ, short retention, lifecycle rules on S3, budget alert,
and the cleanup checklist.

## G. Monitoring

**Q: What metrics does the app expose?** Request count and latency histogram by method/route/status, DB query durations,
DB-up gauge, task counts per status, uptime, version info, and Node.js process metrics.

**Q: Why not use the task ID or URL as a label?** Each unique label value creates a new time series → unbounded
cardinality → memory explosion in Prometheus. We use route *patterns*.

**Q: How do you compute p95 latency?** `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))`.

**Q: Prometheus vs CloudWatch?** Prometheus: pull-based, self-hosted, application metrics, PromQL. CloudWatch: managed,
AWS infrastructure metrics, logs and alarms. We use both.

## H. Common errors and fixes (good to mention)

| Error | Cause | Fix |
|-------|-------|-----|
| `ER_ACCESS_DENIED_ERROR` after changing `.env` | MySQL reads `MYSQL_PASSWORD` only on first init of the volume | Revert password, or reset the volume (`down -v`, data loss) |
| 502 from the proxy | Backend container not running/healthy | `docker compose ps`, `logs backend` |
| `port is already allocated` | Another service on 8080 | Change `APP_PORT` |
| Jenkins `permission denied ... docker.sock` | Jenkins user not in the socket's group | `group_add` with the socket GID |
| Swarm service stuck `0/2` with "No such image" | Image only exists on another node | Push to a registry, deploy with `--with-registry-auth` |
| Prometheus target DOWN | Wrong network/service name | Prometheus must share `taskmgr_app_net`; target `backend:5000` |

## I. Trade-offs to discuss

* Schema created by the app (simple, idempotent) vs a migration tool (versioned history) — fine for one table.
* No authentication — acceptable for a controlled demo; production would add auth (e.g. OIDC/Cognito) before exposure.
* Docker socket in Jenkins — convenient locally, root-equivalent; dedicated agents for shared servers.
* Compose on one EC2 vs ECS/EKS — cheapest and easiest to explain; managed orchestrators add cost and complexity.
