# Jenkins files

| File | Purpose |
|------|---------|
| `Dockerfile` | Jenkins LTS (JDK 21) + Docker CLI + Compose/Buildx plugins + required plugins |
| `plugins.txt` | Plugins installed into the image |
| `docker-compose.yml` | Runs Jenkins on <http://localhost:8081> with the host Docker socket |
| `jobs/backend-build.Jenkinsfile` | Separate job: test + build backend image, trigger deploy with the exact tag |
| `jobs/backend-deploy.Jenkinsfile` | Separate job: deploy a given `BACKEND_TAG` (also used for rollback) |
| `jobs/frontend-deploy.Jenkinsfile` | Separate job: test, build and deploy the frontend only |

The main pipeline is `../Jenkinsfile`. Full setup, credentials, webhook and troubleshooting:
[`../docs/JENKINS_CICD.md`](../docs/JENKINS_CICD.md).

Quick start:

```powershell
docker compose -f jenkins/docker-compose.yml up -d --build
docker compose -f jenkins/docker-compose.yml exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```
