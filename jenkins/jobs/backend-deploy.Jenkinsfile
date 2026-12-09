// Job 2 of the separate-job workflow: "taskmgr-backend-deploy"
// Deploys ONE specific backend image tag (passed by taskmgr-backend-build or
// entered manually - which is also how you roll back) and verifies it.
pipeline {
    agent any
    options { timestamps(); disableConcurrentBuilds(); timeout(time: 15, unit: 'MINUTES') }
    parameters {
        string(name: 'BACKEND_TAG', defaultValue: '', description: 'Image tag to deploy, e.g. 12-a1b2c3d (required)')
        string(name: 'BACKEND_IMAGE', defaultValue: 'taskmgr-backend', description: 'Image repository')
        string(name: 'GIT_COMMIT_SHA', defaultValue: '', description: 'Commit the image was built from (metadata only)')
    }
    environment { COMPOSE_PROJECT_NAME = 'taskmgr' }

    stages {
        stage('Validate input') {
            steps {
                script {
                    if (!params.BACKEND_TAG?.trim()) { error('BACKEND_TAG is required') }
                    if (!(params.BACKEND_TAG ==~ /[A-Za-z0-9_.-]{1,128}/)) { error('BACKEND_TAG contains invalid characters') }
                }
                checkout scm   // for docker-compose.yml and verification scripts
            }
        }
        stage('Ensure image is available') {
            steps {
                sh 'docker image inspect ${BACKEND_IMAGE}:${BACKEND_TAG} >/dev/null 2>&1 || docker pull ${BACKEND_IMAGE}:${BACKEND_TAG}'
            }
        }
        stage('Deploy backend only') {
            steps {
                withCredentials([file(credentialsId: 'taskmgr-env-file', variable: 'ENV_FILE')]) {
                    sh '''
                        export BACKEND_TAG BACKEND_IMAGE GIT_COMMIT="${GIT_COMMIT_SHA}" BUILD_NUMBER DEPLOYED_BY="jenkins:${JOB_NAME}"
                        export DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
                        # --no-deps: recreate only the backend; mysql/frontend/proxy keep running.
                        docker compose --env-file "$ENV_FILE" up -d --no-build --no-deps --wait --wait-timeout 120 backend
                    '''
                }
            }
        }
        stage('Verify') {
            steps {
                withCredentials([file(credentialsId: 'taskmgr-env-file', variable: 'ENV_FILE')]) {
                    sh 'COMPOSE="docker compose --env-file $ENV_FILE" bash scripts/ci/verify-deployment.sh ${BACKEND_TAG}'
                }
            }
        }
    }
    post {
        success { echo "Backend ${params.BACKEND_IMAGE}:${params.BACKEND_TAG} deployed and verified" }
        failure { sh 'docker compose logs --tail 50 backend || true' }
    }
}
