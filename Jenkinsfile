// =============================================================================
// DevOps Task Management System - main CI/CD pipeline (declarative)
//
// Agent requirements (see jenkins/README.md, or use jenkins/docker-compose.yml):
//   bash, git, Docker CLI + Compose plugin, access to a Docker daemon.
//   Node.js is NOT needed on the agent: tests run inside Docker build stages.
//
// Credentials (Manage Jenkins -> Credentials):
//   taskmgr-env-file      Secret file  - production .env for the deploy step (required to deploy)
//   dockerhub-credentials Username + access token (optional, only to push images)
// =============================================================================
pipeline {
    agent any

    options {
        timestamps()
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '20'))
        timeout(time: 45, unit: 'MINUTES')
    }

    parameters {
        booleanParam(name: 'DEPLOY', defaultValue: true, description: 'Deploy to the Docker Compose environment after a successful build')
        booleanParam(name: 'PUSH_IMAGES', defaultValue: false, description: 'Push images to Docker Hub (needs dockerhub-credentials and DOCKERHUB_NAMESPACE)')
        string(name: 'DOCKERHUB_NAMESPACE', defaultValue: '', description: 'Docker Hub user/organisation, e.g. "yourname". Empty = local image names only')
    }

    // Declared here (not only in the job UI) so they are version-controlled and
    // re-registered on every run. githubPush() needs a GitHub webhook to
    // http://<jenkins>:8081/github-webhook/; pollSCM is the fallback if a
    // webhook delivery is missed or Jenkins is not reachable from GitHub.
    triggers {
        githubPush()
        pollSCM('H/5 * * * *')
    }

    environment {
        COMPOSE_PROJECT_NAME = 'taskmgr'
        APP_VERSION          = '1.0.0'
        DOCKER_BUILDKIT      = '1'
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                script {
                    env.SHORT_SHA = sh(script: 'git rev-parse --short=7 HEAD', returnStdout: true).trim()
                    env.FULL_SHA  = sh(script: 'git rev-parse HEAD', returnStdout: true).trim()
                    // Unique, traceable tag: <build number>-<commit SHA>
                    env.IMAGE_TAG = "${env.BUILD_NUMBER}-${env.SHORT_SHA}"
                    def ns = params.DOCKERHUB_NAMESPACE?.trim()
                    def prefix = ns ? "${ns}/" : ''
                    env.BACKEND_IMAGE  = "${prefix}taskmgr-backend"
                    env.FRONTEND_IMAGE = "${prefix}taskmgr-frontend"
                    env.PROXY_IMAGE    = "${prefix}taskmgr-proxy"
                    currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.SHORT_SHA}"
                }
                sh 'echo "Commit ${FULL_SHA} -> image tag ${IMAGE_TAG}"; docker version --format "Docker {{.Server.Version}}"; docker compose version'
            }
        }

        stage('Install dependencies, lint & unit tests') {
            parallel {
                stage('Backend') {
                    steps {
                        // npm ci + eslint + unit tests run inside the "test" build stage.
                        sh 'docker build --target test -t taskmgr-backend-test:${IMAGE_TAG} backend'
                    }
                }
                stage('Frontend') {
                    steps {
                        // npm ci + eslint + Vitest run inside the "test" build stage.
                        sh 'docker build --target test -t taskmgr-frontend-test:${IMAGE_TAG} frontend'
                    }
                }
            }
        }

        stage('Backend integration tests (MySQL)') {
            steps {
                sh 'bash scripts/ci/backend-integration-tests.sh taskmgr-backend-test:${IMAGE_TAG}'
            }
        }

        stage('Build images') {
            steps {
                sh '''
                    docker build --target runtime \
                      --build-arg APP_VERSION=${APP_VERSION} --build-arg GIT_COMMIT=${FULL_SHA} \
                      -t ${BACKEND_IMAGE}:${IMAGE_TAG} backend
                    docker build --target runtime \
                      --build-arg APP_VERSION=${APP_VERSION} --build-arg GIT_COMMIT=${FULL_SHA} \
                      -t ${FRONTEND_IMAGE}:${IMAGE_TAG} frontend
                    docker build -t ${PROXY_IMAGE}:${IMAGE_TAG} nginx
                    docker image ls --filter "reference=*taskmgr-*:${IMAGE_TAG}"
                '''
            }
        }

        stage('Push to Docker Hub') {
            when {
                allOf {
                    expression { params.PUSH_IMAGES }
                    expression { params.DOCKERHUB_NAMESPACE?.trim() }
                }
            }
            steps {
                withCredentials([usernamePassword(credentialsId: 'dockerhub-credentials', usernameVariable: 'DH_USER', passwordVariable: 'DH_TOKEN')]) {
                    sh '''
                        echo "$DH_TOKEN" | docker login -u "$DH_USER" --password-stdin
                        for img in ${BACKEND_IMAGE} ${FRONTEND_IMAGE} ${PROXY_IMAGE}; do
                          docker push ${img}:${IMAGE_TAG}
                          docker tag ${img}:${IMAGE_TAG} ${img}:latest
                          docker push ${img}:latest
                        done
                    '''
                }
            }
            post {
                always { sh 'docker logout || true' }
            }
        }

        stage('Deploy (Docker Compose)') {
            when { expression { params.DEPLOY } }
            steps {
                withCredentials([file(credentialsId: 'taskmgr-env-file', variable: 'ENV_FILE')]) {
                    script {
                        env.DEPLOYED_AT = sh(script: 'date -u +%Y-%m-%dT%H:%M:%SZ', returnStdout: true).trim()
                    }
                    // Record the currently running tag so a failed deploy can be rolled back by hand.
                    sh '''
                        docker inspect --format '{{.Config.Image}}' taskmgr-backend-1 > previous-backend-image.txt 2>/dev/null || echo "none" > previous-backend-image.txt
                        echo "Previously running backend image: $(cat previous-backend-image.txt)"
                        export GIT_COMMIT=${FULL_SHA} BUILD_NUMBER=${BUILD_NUMBER} DEPLOYED_BY="jenkins:${JOB_NAME}" DEPLOY_PLATFORM="${DEPLOY_PLATFORM:-docker-compose}"
                        docker compose --env-file "$ENV_FILE" up -d --no-build --remove-orphans --wait --wait-timeout 180
                        docker compose --env-file "$ENV_FILE" ps
                    '''
                }
            }
        }

        stage('Verify deployment') {
            when { expression { params.DEPLOY } }
            steps {
                withCredentials([file(credentialsId: 'taskmgr-env-file', variable: 'ENV_FILE')]) {
                    sh 'COMPOSE="docker compose --env-file $ENV_FILE" bash scripts/ci/verify-deployment.sh ${IMAGE_TAG}'
                }
            }
        }

        stage('Record deployment metadata') {
            steps {
                sh '''
                    cat > deploy-metadata.json <<EOF
{
  "job": "${JOB_NAME}",
  "build": ${BUILD_NUMBER},
  "commit": "${FULL_SHA}",
  "imageTag": "${IMAGE_TAG}",
  "images": ["${BACKEND_IMAGE}:${IMAGE_TAG}", "${FRONTEND_IMAGE}:${IMAGE_TAG}", "${PROXY_IMAGE}:${IMAGE_TAG}"],
  "deployed": ${DEPLOY},
  "deployedAt": "${DEPLOYED_AT:-}",
  "pushed": ${PUSH_IMAGES}
}
EOF
                    cat deploy-metadata.json
                '''
                archiveArtifacts artifacts: 'deploy-metadata.json', fingerprint: true
            }
        }
    }

    post {
        failure {
            echo "Pipeline FAILED for ${env.IMAGE_TAG}. See the stage logs above."
            sh '''
                docker compose ps || true
                docker compose logs --tail 60 backend proxy || true
                if [ -f previous-backend-image.txt ]; then
                  echo "To roll back, redeploy the previous image: $(cat previous-backend-image.txt)"
                fi
            '''
        }
        success {
            echo "Pipeline succeeded: ${env.IMAGE_TAG}"
        }
        always {
            // Remove only this build's throwaway test images.
            sh 'docker image rm taskmgr-backend-test:${IMAGE_TAG} taskmgr-frontend-test:${IMAGE_TAG} >/dev/null 2>&1 || true'
        }
    }
}
