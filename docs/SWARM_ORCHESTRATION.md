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
* Only replicas whose health check passes receive traffic and count as "running" during updates. The backend's
  check is defined in the stack file (not only in the image), so it also applies to a broken image.
* Every backend response carries `X-Served-By: <container hostname>`; the DevOps page's *Load-balancing probe*
  sends 12 requests and shows how many each replica answered.

## 3. Multi-node cluster on AWS EC2 (live)

The stack runs on a real three-node Swarm in `ap-south-1`, next to the Compose deployment:

| Node | Instance | Role |
|------|----------|------|
| `taskmgr-devops` (172.31.44.219) | c7i-flex.large (the existing server) | **manager / leader**, database node (`taskmgr.db=true`), private registry |
| `taskmgr-swarm-worker-1` | t3.micro | worker |
| `taskmgr-swarm-worker-2` | t3.micro | worker |

* **Stack name `taskswarm`, port 8080.** The Compose project on the same host is called `taskmgr`; a stack with that
  name would reuse its networks and, worse, its database volume `taskmgr_db_data`. The Swarm stack therefore has its
  own networks (`taskswarm_*`) and its own database volume, and the live site on port 80 is not affected.
* **Images come from a private registry.** An image built on the manager does not exist on the workers. A `registry:2`
  service is published on port 5000; through the routing mesh `127.0.0.1:5000` reaches it from every node, and
  Docker accepts plain HTTP for localhost, so no TLS setup is needed.
* **Security group:** TCP 2377 (cluster management), TCP/UDP 7946 (gossip) and UDP 4789 (overlay VXLAN) are allowed
  **only between members of the same security group**; port 8080 only from the admin IP.

### How it was built

```bash
# 1. security group: Swarm ports from the SG itself, 8080 from the admin IP
aws ec2 authorize-security-group-ingress --group-id <sg> --ip-permissions   'IpProtocol=tcp,FromPort=2377,ToPort=2377,UserIdGroupPairs=[{GroupId=<sg>}]'   'IpProtocol=tcp,FromPort=7946,ToPort=7946,UserIdGroupPairs=[{GroupId=<sg>}]'   'IpProtocol=udp,FromPort=7946,ToPort=7946,UserIdGroupPairs=[{GroupId=<sg>}]'   'IpProtocol=udp,FromPort=4789,ToPort=4789,UserIdGroupPairs=[{GroupId=<sg>}]'   'IpProtocol=tcp,FromPort=8080,ToPort=8080,IpRanges=[{CidrIp=<admin-ip>/32}]'

# 2. two workers (Docker + 1 GB swap via user data), tagged Project=taskmgr
aws ec2 run-instances --image-id <al2023-ami> --instance-type t3.micro --count 2   --key-name taskmgr-key --subnet-id <subnet> --security-group-ids <sg>   --user-data file://scripts/aws/swarm-worker-user-data.sh   --metadata-options HttpTokens=required   --tag-specifications 'ResourceType=instance,Tags=[{Key=Project,Value=taskmgr},{Key=Role,Value=swarm-worker}]'

# 3. manager
docker swarm init --advertise-addr <manager-private-ip>
docker swarm join-token -q worker
# 4. each worker
sudo docker swarm join --token <token> <manager-private-ip>:2377

# 5. manager: registry, image push, secrets, label and deploy in one script
git clone https://github.com/surajydev/Project361.git ~/swarm-src && cd ~/swarm-src
./scripts/aws/swarm-ec2-deploy.sh 8-8db6344        # tag of the images Jenkins built
```

[scripts/aws/swarm-ec2-deploy.sh](../scripts/aws/swarm-ec2-deploy.sh) creates the registry service if needed, pushes
`taskmgr-*:<tag>` to it, creates the two DB secrets from the server's `.env` (values are never printed), labels the
database node and deploys `taskswarm` on port 8080 with demo data.

### Verified results

| Test | What was done | Result |
|------|---------------|--------|
| Spread | `docker stack ps taskswarm` | replicas on all three nodes; MySQL on the labelled manager |
| Routing mesh | `curl http://<any-node-ip>:8080/api/ready` | ready through the manager **and** both workers |
| Load balancing | 12 requests | split 6/6 between the two backend replicas |
| Scaling | `docker service scale taskswarm_backend=4` | 4/4 on three nodes, 16 requests split 4/4/4/4 |
| Self-healing | `docker kill` one backend container | Swarm reported 3/4 and started a replacement within seconds |
| **Node failure** | Docker stopped on worker-2 (2 backends, 1 frontend, 1 proxy) | node `Down`; its tasks rescheduled to the other nodes in ~30 s; **40/40 requests OK** during the failure |
| Automatic rollback | `docker service update --image nginxinc/nginx-unprivileged:1.28-alpine taskswarm_backend` | "update rolled back due to failure"; image back to `taskmgr-backend:8-8db6344`; requests stayed 200 |

### Lesson: the health check belongs in the stack file

The first rollback test kept the broken image: Swarm only rolls back when a new task **fails**, and the health check
lived only in our backend image. The nginx test image has no health check, so its tasks looked "running" and the
update was accepted. The backend service now defines its own `healthcheck:` in `swarm/docker-stack.yml`, which Swarm
applies to whatever image is deployed; an image that does not answer `/api/health` never becomes healthy, the update
fails and Swarm rolls back automatically.

### Operating the cluster

```bash
docker node ls                                   # three nodes Ready, one Leader
docker stack services taskswarm                  # replicas per service
docker stack ps taskswarm --filter desired-state=running   # which node runs what
docker service scale taskswarm_backend=4
docker service rollback taskswarm_backend
./scripts/aws/swarm-ec2-deploy.sh --remove       # remove the stack (secrets, registry and volume kept)
```

Workers can be stopped when not needed (`aws ec2 stop-instances`); after a start they rejoin automatically and
Swarm schedules tasks on them again. To spread tasks evenly after a node returns:
`docker service update --force taskswarm_backend`.

### Single-host / other clusters

For another multi-node cluster without the private registry, push the images to Docker Hub and set
`BACKEND_IMAGE=yourname/taskmgr-backend` etc. before `docker stack deploy -c swarm/docker-stack.yml --with-registry-auth taskmgr`.
`scripts/swarm-deploy.sh` does the label/secrets/deploy steps using `.env` on a host that runs only Swarm.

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
docker service ps taskmgr_backend        # new task never becomes healthy -> update fails -> rolled back
# (works because the backend health check is defined in the stack file; see section 3)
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
