# Jenkins CI/CD

## 1. Chosen deployment method (and why)

For the local demonstration Jenkins runs **in a Docker container on the same Docker Desktop**
(`jenkins/docker-compose.yml`). The host's Docker socket is mounted into the Jenkins container, so
`docker build` and `docker compose up` in the pipeline talk to the **same Docker daemon** that runs the
application. This is configured explicitly: it is not assumed that an agent can reach the deployment
host.

Consequences that the pipeline is designed around:

* `localhost` inside Jenkins is the Jenkins container, **not** your PC. Deployment verification therefore runs
  *inside* the app containers (`docker compose exec ...`), see `scripts/ci/verify-deployment.sh`.
* Paths in the Jenkins workspace do not exist on the Docker host, so `docker-compose.yml` has **no bind mounts**
  and tests run inside Docker build stages / throwaway containers.
* Access to `docker.sock` is root-equivalent on that machine. Acceptable for a personal demo; on a shared
  server use a dedicated build agent VM.

For AWS, Jenkins should deploy to EC2 over SSH (or run an agent on the EC2 host); see section 9.

## 2. Start Jenkins

```powershell
docker compose -f jenkins/docker-compose.yml up -d --build
docker compose -f jenkins/docker-compose.yml exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```

Open <http://localhost:8081>, paste the password, choose **Install suggested plugins**, create the admin user.

Check Docker access from Jenkins:

```powershell
docker compose -f jenkins/docker-compose.yml exec jenkins docker version
docker compose -f jenkins/docker-compose.yml exec jenkins docker compose version
```

If you see `permission denied ... docker.sock`, find the socket's group id and use it in `group_add`:
`docker compose -f jenkins/docker-compose.yml exec -u root jenkins stat -c %g /var/run/docker.sock`.

### Required plugins

Pre-installed by `jenkins/plugins.txt`: Pipeline (`workflow-aggregator`), Git, GitHub, Credentials Binding,
Timestamper, Pipeline Stage View, Workspace Cleanup, Docker Pipeline.

### Global tool configuration

Nothing to configure: the pipeline needs only `git`, `bash` and the Docker CLI, which are in the image.
Node.js is **not** installed in Jenkins on purpose — Node runs inside the build containers (same version as production).

## 3. Credentials (Manage Jenkins → Credentials → System → Global)

| ID | Kind | Content | Required for |
|----|------|---------|--------------|
| `taskmgr-env-file` | Secret file | Upload a `.env` (copy of `.env.example` with real passwords) | Deploy stages |
| `dockerhub-credentials` | Username with password | Docker Hub username + **access token** (Account settings → Personal access tokens) | Push stage only |
| `github-token` *(optional)* | Username with password / Secret text | GitHub PAT, only if the repository is private | Checkout |

Credentials are never written to the repository or printed: `withCredentials` masks them in the log.

> If you already run the stack manually with your local `.env`, upload **that same file** as
> `taskmgr-env-file`. MySQL only accepts the password it was initialised with.

## 4. Create the main pipeline job

1. **New Item** → name `taskmgr-pipeline` → **Pipeline**.
2. *Build Triggers*: tick **GitHub hook trigger for GITScm polling** (and/or **Poll SCM** `H/5 * * * *` as fallback).
3. *Pipeline*: **Pipeline script from SCM** → Git → repository URL → branch `*/main` → Script Path `Jenkinsfile`.
4. Save → **Build with Parameters**.

| Parameter | Default | Meaning |
|-----------|---------|---------|
| `DEPLOY` | true | Deploy with Docker Compose and verify |
| `PUSH_IMAGES` | false | Push to Docker Hub (needs `DOCKERHUB_NAMESPACE` + credentials) |
| `DOCKERHUB_NAMESPACE` | empty | Your Docker Hub user/org, used as image prefix |

### Stages of `Jenkinsfile`

| # | Stage | What really happens | Fails the build when |
|---|-------|---------------------|----------------------|
| 1 | Checkout | `checkout scm`; computes `IMAGE_TAG=<BUILD_NUMBER>-<sha7>` | repo unreachable |
| 2 | Install dependencies, lint & unit tests (parallel) | `docker build --target test` for backend and frontend → `npm ci`, ESLint, `node --test` / Vitest | any lint error or failing test |
| 3 | Backend integration tests | `scripts/ci/backend-integration-tests.sh`: private network + throwaway MySQL (tmpfs) + `npm run test:integration` | any failing CRUD/DB test, DB not starting |
| 4 | Build images | runtime images for backend, frontend, proxy, tagged `IMAGE_TAG`; OCI labels with commit SHA | build error |
| 5 | Push to Docker Hub | *conditional* (`PUSH_IMAGES` && namespace): push `IMAGE_TAG` and `latest` | login/push error |
| 6 | Deploy | records previous image; `docker compose --env-file <secret> up -d --no-build --wait` with metadata env vars | a container is not healthy within 180 s |
| 7 | Verify deployment | `scripts/ci/verify-deployment.sh IMAGE_TAG`: `/api/ready` = 200, proxy routes `/api` and `/`, running backend reports the **new** tag | any check fails |
| 8 | Record metadata | writes and archives `deploy-metadata.json` (fingerprinted) | – |
| post | failure | prints `docker compose ps`, logs and the previous image for rollback | – |

The DevOps page of the application then shows the same image tag, commit, build number and deploy time.

## 5. Separate-job workflow

Files in `jenkins/jobs/`. Create three Pipeline jobs with *Pipeline script from SCM* and these script paths:

| Job name (must match) | Script path | Does |
|-----------------------|-------------|------|
| `taskmgr-backend-build` | `jenkins/jobs/backend-build.Jenkinsfile` | lint, unit + integration tests, build `taskmgr-backend:<build>-<sha>`, optional push, triggers deploy |
| `taskmgr-backend-deploy` | `jenkins/jobs/backend-deploy.Jenkinsfile` | parameter `BACKEND_TAG`; recreates **only** the backend (`--no-deps`), verifies the tag is running |
| `taskmgr-frontend-deploy` | `jenkins/jobs/frontend-deploy.Jenkinsfile` | tests + builds frontend (or redeploys an existing `FRONTEND_TAG`), recreates only the frontend, verifies |

**How the tag is passed:** the build job calls

```groovy
build job: 'taskmgr-backend-deploy', parameters: [string(name: 'BACKEND_TAG', value: env.IMAGE_TAG), ...]
```

so the deploy job deploys exactly the image that was tested — never "latest". `docker-compose.yml` uses
`${BACKEND_TAG:-${IMAGE_TAG:-local}}` per service, so one service can be updated without touching the others.

**Rollback** = run `taskmgr-backend-deploy` manually with the previous tag (shown in the failed build log and in
`deploy-metadata.json` of earlier builds).

## 6. GitHub webhook

Jenkins must be reachable from the internet for GitHub to call it. A laptop behind NAT is not, so choose one:

* **Polling fallback (works everywhere):** job → *Build Triggers* → **Poll SCM** → `H/2 * * * *`.
* **Webhook via a tunnel** (e.g. ngrok / Cloudflare Tunnel to `localhost:8081`), or Jenkins on EC2:
  GitHub repo → *Settings → Webhooks → Add webhook* → Payload URL `https://<public-jenkins>/github-webhook/`
  (trailing slash required) → content type `application/json` → *Just the push event*.
  In Jenkins: *Manage Jenkins → System → Jenkins URL* must be the public URL.
  GitHub shows a green tick on the webhook's *Recent Deliveries* when it works.

## 7. Test a change end-to-end

```powershell
git checkout -b feature/demo-change
# e.g. change APP_VERSION in Jenkinsfile to 1.0.1, or edit a UI text
git commit -am "Demo: bump version"
git push -u origin feature/demo-change     # open a PR, merge to main
```

Expected: a build starts (webhook or within the polling interval) → all stages green → the DevOps page shows the
new **image tag / commit / build number**, and `docker compose ps` shows containers recreated a few seconds ago.

To prove the pipeline **fails** properly: break a test (e.g. change an expected status in
`backend/tests/api.unit.test.js`), push, and observe the build fail at stage 2 with nothing deployed.

## 8. Logs and troubleshooting

* Build log: job → build → **Console Output**; per-stage view: **Stage View**.
* Archived metadata: build → **Artifacts → deploy-metadata.json**.

| Error | Fix |
|-------|-----|
| `docker: not found` | Jenkins not started from `jenkins/docker-compose.yml` (image without Docker CLI) |
| `permission denied while trying to connect to the Docker daemon socket` | Adjust `group_add` (see section 2) |
| `ERROR: Could not find credentials entry with ID 'taskmgr-env-file'` | Create the secret-file credential (section 3) |
| `No such DSL method 'timestamps'` | Install the Timestamper plugin |
| Deploy stage: `ER_ACCESS_DENIED_ERROR` in backend logs | The uploaded env file's `DB_PASSWORD` differs from the one the MySQL volume was created with |
| `Bind for 0.0.0.0:8080 failed` | Something else uses 8080 – set `APP_PORT` in the env file |
| Webhook delivery 403/404 | URL must end with `/github-webhook/`; CSRF is not involved for this endpoint; check the Jenkins URL setting |

## 9. AWS variant

Recommended: Jenkins builds and **pushes** images to Docker Hub (`PUSH_IMAGES=true`); the EC2 host pulls them.
Add a stage (or a separate job) that runs over SSH with an `sshagent` credential:

```groovy
sshagent(['ec2-deploy-key']) {
  sh 'ssh -o StrictHostKeyChecking=accept-new ec2-user@<EC2_HOST> "cd taskmgr && IMAGE_TAG=${IMAGE_TAG} docker compose -f docker-compose.aws.yml pull && IMAGE_TAG=${IMAGE_TAG} docker compose -f docker-compose.aws.yml up -d --wait"'
}
```

Then verify with `curl -fsS http://<EC2_HOST>/api/ready`. Keep SSH (22) open only to the Jenkins server's IP.
