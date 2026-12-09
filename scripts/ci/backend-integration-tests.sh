#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# Runs the backend integration tests against a throwaway MySQL container on a
# private Docker network. Nothing is bind-mounted, so this works from a Jenkins
# agent that talks to the host Docker daemon through /var/run/docker.sock.
#
# Usage: scripts/ci/backend-integration-tests.sh <backend-test-image>
#   (the image is built with: docker build --target test -t <image> backend)
# Exit code is the test result. Containers/network are always removed.
# -----------------------------------------------------------------------------
set -euo pipefail
# Git Bash on Windows rewrites "/var/lib/..." into Windows paths; disable that.
# (No effect on Linux Jenkins agents.)
export MSYS_NO_PATHCONV=1

TEST_IMAGE="${1:?usage: $0 <backend-test-image>}"
SUFFIX="${BUILD_TAG:-local}-$$"
SUFFIX="$(printf '%s' "$SUFFIX" | tr -c 'a-zA-Z0-9_.-' '-')"
NET="taskmgr-ci-net-${SUFFIX}"
DB="taskmgr-ci-mysql-${SUFFIX}"
DB_PASS="ci_$(date +%s)_$RANDOM"   # throwaway, never leaves this script

cleanup() {
  docker rm -f "$DB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[ci] Creating network $NET and test database $DB"
docker network create "$NET" >/dev/null
docker run -d --name "$DB" --network "$NET" --network-alias mysql-test \
  -e MYSQL_RANDOM_ROOT_PASSWORD=yes \
  -e MYSQL_DATABASE=task_db_test \
  -e MYSQL_USER=taskuser_test \
  -e MYSQL_PASSWORD="$DB_PASS" \
  --tmpfs /var/lib/mysql \
  --health-cmd "mysqladmin ping -h 127.0.0.1 -u taskuser_test -p$DB_PASS --silent" \
  --health-interval 3s --health-timeout 3s --health-retries 40 \
  mysql:8.4 >/dev/null

echo "[ci] Waiting for MySQL to become healthy..."
for i in $(seq 1 60); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$DB")"
  [ "$status" = "healthy" ] && break
  if [ "$i" -eq 60 ]; then
    echo "[ci] ERROR: test MySQL did not become healthy"; docker logs --tail 50 "$DB"; exit 1
  fi
  sleep 2
done

echo "[ci] Running integration tests in $TEST_IMAGE"
docker run --rm --network "$NET" \
  -e TEST_DB_HOST=mysql-test \
  -e TEST_DB_PORT=3306 \
  -e TEST_DB_USER=taskuser_test \
  -e TEST_DB_PASSWORD="$DB_PASS" \
  -e TEST_DB_NAME=task_db_test \
  -e REQUIRE_INTEGRATION_TESTS=true \
  "$TEST_IMAGE" npm run test:integration
echo "[ci] Integration tests passed"
