// Job 1 of the separate-job workflow: "taskmgr-backend-build"
// Tests and builds the backend image, tags it <build>-<sha>, optionally pushes
// it, then triggers "taskmgr-backend-deploy" with that EXACT tag.
pipeline {
    agent any
    options { timestamps(); disableConcurrentBuilds(); timeout(time: 30, unit: 'MINUTES') }
    parameters {
        booleanParam(name: 'TRIGGER_DEPLOY', defaultValue: true, description: 'Trigger taskmgr-backend-deploy on success')
        booleanParam(name: 'PUSH_IMAGES', defaultValue: false, description: 'Push to Docker Hub')
        string(name: 'DOCKERHUB_NAMESPACE', defaultValue: '', description: 'Docker Hub namespace (empty = local only)')
    }
    environment { APP_VERSION = '1.0.0' }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                script {
                    env.SHORT_SHA = sh(script: 'git rev-parse --short=7 HEAD', returnStdout: true).trim()
                    env.FULL_SHA  = sh(script: 'git rev-parse HEAD', returnStdout: true).trim()
                    env.IMAGE_TAG = "${env.BUILD_NUMBER}-${env.SHORT_SHA}"
                    def ns = params.DOCKERHUB_NAMESPACE?.trim()
                    env.BACKEND_IMAGE = ns ? "${ns}/taskmgr-backend" : 'taskmgr-backend'
                }
            }
        }
        stage('Lint & unit tests') {
            steps { sh 'docker build --target test -t taskmgr-backend-test:${IMAGE_TAG} backend' }
        }
        stage('Integration tests') {
            steps { sh 'bash scripts/ci/backend-integration-tests.sh taskmgr-backend-test:${IMAGE_TAG}' }
        }
        stage('Build image') {
            steps {
                sh 'docker build --target runtime --build-arg APP_VERSION=${APP_VERSION} --build-arg GIT_COMMIT=${FULL_SHA} -t ${BACKEND_IMAGE}:${IMAGE_TAG} backend'
            }
        }
        stage('Push') {
            when { allOf { expression { params.PUSH_IMAGES }; expression { params.DOCKERHUB_NAMESPACE?.trim() } } }
            steps {
                withCredentials([usernamePassword(credentialsId: 'dockerhub-credentials', usernameVariable: 'DH_USER', passwordVariable: 'DH_TOKEN')]) {
                    sh 'echo "$DH_TOKEN" | docker login -u "$DH_USER" --password-stdin && docker push ${BACKEND_IMAGE}:${IMAGE_TAG}; rc=$?; docker logout; exit $rc'
                }
            }
        }
        stage('Trigger deployment') {
            when { expression { params.TRIGGER_DEPLOY } }
            steps {
                // The tag is passed explicitly: the deploy job never guesses "latest".
                build job: 'taskmgr-backend-deploy', wait: true, propagate: true, parameters: [
                    string(name: 'BACKEND_TAG', value: env.IMAGE_TAG),
                    string(name: 'BACKEND_IMAGE', value: env.BACKEND_IMAGE),
                    string(name: 'GIT_COMMIT_SHA', value: env.FULL_SHA)
                ]
            }
        }
    }
    post {
        success { echo "Built ${env.BACKEND_IMAGE}:${env.IMAGE_TAG}" }
        always { sh 'docker image rm taskmgr-backend-test:${IMAGE_TAG} >/dev/null 2>&1 || true' }
    }
}
