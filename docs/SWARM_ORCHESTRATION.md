# Docker Swarm Orchestration

## 1. Compose vs Swarm

| | Docker Compose | Docker Swarm |
|-|----------------|--------------|
| Scope | One Docker engine (one host) | Cluster of engines (managers + workers) |
| Unit | Container | **Service** = desired state (image, replicas, update policy); Swarm creates **tasks** (containers) to match |
| Scaling | `--scale` on one host, no LB built in | `docker service scale`; replicas spread across nodes |
| Self-healing | `restart:` policy on that host | Failed tasks/nodes are rescheduled elsewhere |
| Load balancing | none (our Nginx proxy) | Service **VIP** + **routing mesh** (IPVS) |
| Updates | recreate containers | **Rolling updates** with health monitoring and automatic **rollback** |
| Secrets | env vars / files | Encrypted **Docker secrets** mounted at `/run/secrets/*` |
| Networks | bridge (single host) | **overlay** (spans hosts, VXLAN) |
| File | `docker-compose.yml` (`build:` allowed) | `swarm/docker-stack.yml` (images only, `deploy:` section) |

## 2. What the stack contains (`swarm/docker-stack.yml`)

| Service | Replicas | Notes |
|---------|----------|-------|
| `proxy` | 2 | Published on port 8080 via the **ingress routing mesh**; Nginx config delivered as a Docker **config** (`nginx/nginx.swarm.conf`) |
| `frontend` | 2 | Static UI |
| `backend` | 2 (scale to 4) | Rolling update `start-first`, `parallelism: 1`, `monitor: 30s`, `failure_action: rollback`; DB password from secret via `DB_PASSWORD_FILE` |
| `mysql` | 1 | Stateful: **not** replicated; pinned with `node.labels.taskmgr.db == true` so its volume stays on one node; on the internal overlay `data_net` only |

### Service discovery and load balancing

* Every service gets a DNS name on its overlay network. `backend` resolves to a **virtual IP**; IPVS on each node
  balances connections across healthy backend tasks. `tasks.backend` returns the individual task IPs.
* Nginx `proxy_pass` uses a variable + `resolver 127.0.0.11`, so it re-resolves names and opens a new upstream
  connection per request — successive API calls land on different replicas.
* The **routing mesh** makes port 8080 reachable on *every* node, even nodes without a proxy task.
* Only replicas whose image `HEALTHCHECK` passes receive traffic and count as "running" during updates.
* Every backend response carries `X-Served-By: <container hostname>`; the DevOps page's *Load-balancing probe*
  sends 12 requests and shows how many each replica answered.

## 3. Multi-node deployment (Linux, e.g. 3 × EC2 t3.small)

Security group between the nodes: TCP 2377 (cluster management, managers), TCP/UDP 7946 (node gossip), UDP 4789 (overlay VXLAN). Public: 8080 (or 80) only.

```bash
# manager
docker swarm init --advertise-addr <manager-private-ip>
docker swarm join-token worker              # copy the printed command
# each worker
docker swarm join --token <token> <manager-private-ip>:2377
# manager
docker node ls
docker node update --label-add taskmgr.db=true <manager-hostname>
printf '%s' '<app-db-password>'  | docker secret create taskmgr_db_password -
printf '%s' '<root-db-password>' | docker secret create taskmgr_db_root_password -
export BACKEND_IMAGE=yourname/taskmgr-backend FRONTEND_IMAGE=yourname/taskmgr-frontend PROXY_IMAGE=yourname/taskmgr-proxy IMAGE_TAG=<tag>
docker stack deploy -c swarm/docker-stack.yml --with-registry-auth taskmgr
```

(`scripts/swarm-deploy.sh` does the label/secrets/deploy steps using `.env`.)
Images must come from a registry all nodes can reach (Docker Hub): a locally built image exists only on the node that built it.

## 4. Single-node demo on Docker Desktop (Windows)

```powershell
docker compose build                              # builds taskmgr-*:local images
docker compose down                               # free port 8080 used by the Compose stack (data kept)
.\scripts\swarm-deploy.ps1                        # swarm init (if needed), secrets from .env, deploy
docker stack services taskmgr                     # wait until REPLICAS show 2/2, 1/1 ...
```

Open <http://localhost:8080>. The Swarm stack has its **own** database volume (`taskmgr_db_data`
created by the stack), so it starts empty unless `SEED_DEMO_DATA=true`.

### Honest limitations on Docker Desktop

* Docker Desktop runs **one** Docker engine (one Linux VM). `docker swarm init` creates a **single-node** swarm.
  Replication, rolling updates, rollback, secrets, configs, overlay networks, VIP load balancing and the routing
  mesh all work — but every replica runs on the same node, so **node failure / cross-host scheduling cannot be
  demonstrated**. Do not present it as a multi-node cluster.
* Multi-node options: 2–3 EC2 instances (section 3), or VMs (e.g. Multipass/VirtualBox) on one PC.
* Leaving swarm mode afterwards: `docker swarm leave --force` (removes the stack, secrets and configs of this node).

## 5. Demonstrations

### Scale backend 2 → 4

```powershell
docker service scale taskmgr_backend=4
docker service ps taskmgr_backend --filter desired-state=running
```
Then press **Send 12 requests** on the DevOps page: four different `X-Served-By` hostnames appear.
Or from PowerShell:
```powershell
1..12 | % { (Invoke-WebRequest http://localhost:8080/api/health -UseBasicParsing).Headers['X-Served-By'] } | Group-Object | Select Name,Count
```

### Self-healing

```powershell
docker ps --filter name=taskmgr_backend -q | Select-Object -First 1 | % { docker kill $_ }
docker service ps taskmgr_backend        # a replacement task is started automatically
```

### Rolling update

```powershell
# create a new version (any code change, or just a new tag of the same image for the demo)
docker tag taskmgr-backend:local taskmgr-backend:v2
docker service update --image taskmgr-backend:v2 --env-add IMAGE_TAG=v2 taskmgr_backend
docker service ps taskmgr_backend        # old tasks Shutdown one by one, new ones Running
```
Keep the DevOps page open and refresh: the app stays available (start-first + health checks).

### Rollback

Manual:
```powershell
docker service rollback taskmgr_backend
docker service inspect taskmgr_backend --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}'
```
Automatic (failure_action: rollback): deploy an image whose health check fails, e.g.
```powershell
docker service update --image nginxinc/nginx-unprivileged:1.28-alpine taskmgr_backend
docker service ps taskmgr_backend        # new task fails health check -> update paused -> rolled back
```

### Cleanup

```powershell
.\scripts\swarm-deploy.ps1 -Remove        # docker stack rm taskmgr
docker secret rm taskmgr_db_password taskmgr_db_root_password
docker volume rm taskmgr_db_data          # only if you want to delete the Swarm database
docker swarm leave --force                # leave swarm mode
docker compose up -d --wait               # back to the Compose deployment
```

## 6. ECS is a different path

Docker Swarm cannot deploy to Amazon ECS. ECS (with Fargate or EC2 capacity) is AWS's own orchestrator with
task definitions and services; migrating would mean writing ECS task definitions (or using AWS Copilot/CDK).
It is out of scope here and mentioned only as an alternative.
