// Job 3 of the separate-job workflow: "taskmgr-frontend-deploy"
// Tests, builds and deploys the frontend image on its own, then verifies that
// the proxy serves the new UI. Backend and database are not restarted.
pipeline {
    agent any
    options { timestamps(); disableConcurrentBuilds(); timeout(time: 20, unit: 'MINUTES') }
    parameters {
        string(name: 'FRONTEND_TAG', defaultValue: '', description: 'Deploy an existing tag (rollback). Empty = build a new one from this commit')
        string(name: 'DOCKERHUB_NAMESPACE', defaultValue: '', description: 'Docker Hub namespace (empty = local only)')
    }
    environment { COMPOSE_PROJECT_NAME = 'taskmgr'; APP_VERSION = '1.0.0' }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                script {
                    env.SHORT_SHA = sh(script: 'git rev-parse --short=7 HEAD', returnStdout: true).trim()
                    env.FULL_SHA  = sh(script: 'git rev-parse HEAD', returnStdout: true).trim()
                    env.BUILD_NEW = params.FRONTEND_TAG?.trim() ? 'false' : 'true'
                    env.FRONTEND_TAG = params.FRONTEND_TAG?.trim() ?: "${env.BUILD_NUMBER}-${env.SHORT_SHA}"
                    if (!(env.FRONTEND_TAG ==~ /[A-Za-z0-9_.-]{1,128}/)) { error('FRONTEND_TAG contains invalid characters') }
                    def ns = params.DOCKERHUB_NAMESPACE?.trim()
                    env.FRONTEND_IMAGE = ns ? "${ns}/taskmgr-frontend" : 'taskmgr-frontend'
                }
            }
        }
        stage('Lint, test & build') {
            when { environment name: 'BUILD_NEW', value: 'true' }
            steps {
                sh 'docker build --target test -t taskmgr-frontend-test:${FRONTEND_TAG} frontend'
                sh 'docker build --target runtime --build-arg APP_VERSION=${APP_VERSION} --build-arg GIT_COMMIT=${FULL_SHA} -t ${FRONTEND_IMAGE}:${FRONTEND_TAG} frontend'
            }
        }
        stage('Deploy frontend only') {
            steps {
                withCredentials([file(credentialsId: 'taskmgr-env-file', variable: 'ENV_FILE')]) {
                    sh '''
                        docker image inspect ${FRONTEND_IMAGE}:${FRONTEND_TAG} >/dev/null 2>&1 || docker pull ${FRONTEND_IMAGE}:${FRONTEND_TAG}
                        export FRONTEND_TAG FRONTEND_IMAGE
                        docker compose --env-file "$ENV_FILE" up -d --no-build --no-deps --wait --wait-timeout 120 frontend
                    '''
                }
            }
        }
        stage('Verify') {
            steps {
                withCredentials([file(credentialsId: 'taskmgr-env-file', variable: 'ENV_FILE')]) {
                    sh 'COMPOSE="docker compose --env-file $ENV_FILE" bash scripts/ci/verify-deployment.sh'
                }
            }
        }
    }
    post {
        success { echo "Frontend ${env.FRONTEND_IMAGE}:${env.FRONTEND_TAG} deployed and verified" }
        always { sh 'docker image rm taskmgr-frontend-test:${FRONTEND_TAG} >/dev/null 2>&1 || true' }
    }
}
