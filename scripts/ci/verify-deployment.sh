#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# Verifies a Docker Compose deployment from INSIDE the containers, so it works
# no matter where the Jenkins agent runs (no reliance on "localhost").
#
# Usage: scripts/ci/verify-deployment.sh [expected-backend-image-tag]
# Checks:
#   1. backend /api/ready returns 200 (backend up AND MySQL reachable)
#   2. proxy routes /api/health to the backend and serves the UI
#   3. (optional) the running backend reports the expected image tag
# Exits non-zero on any failure, which fails the pipeline.
# -----------------------------------------------------------------------------
set -euo pipefail

EXPECTED_TAG="${1:-}"
COMPOSE="${COMPOSE:-docker compose}"
ATTEMPTS="${VERIFY_ATTEMPTS:-30}"

backend_get() {
  $COMPOSE exec -T backend node -e "
    fetch('http://127.0.0.1:5000$1').then(async r => { process.stdout.write(await r.text()); process.exit(r.ok ? 0 : 1); })
      .catch(e => { console.error(e.message); process.exit(1); })"
}
proxy_get() {
  $COMPOSE exec -T proxy wget -q -O - "http://127.0.0.1:8080$1"
}

echo "[verify] Waiting for backend readiness (/api/ready)..."
for i in $(seq 1 "$ATTEMPTS"); do
  if out="$(backend_get /api/ready 2>/dev/null)"; then
    echo "[verify] backend ready: $out"
    break
  fi
  if [ "$i" -eq "$ATTEMPTS" ]; then
    echo "[verify] FAILED: backend not ready after $ATTEMPTS attempts"
    $COMPOSE ps
    $COMPOSE logs --tail 40 backend mysql || true
    exit 1
  fi
  sleep 3
done

echo "[verify] Checking reverse proxy routing..."
proxy_get /api/health | grep -q '"status":"healthy"' || { echo "[verify] FAILED: proxy -> backend /api/health"; exit 1; }
proxy_get / | grep -qi '<div id="root">' || { echo "[verify] FAILED: proxy -> frontend index.html"; exit 1; }
echo "[verify] proxy routes /api and / correctly"

if [ -n "$EXPECTED_TAG" ]; then
  running_tag="$(backend_get /api/devops/status | grep -o '"imageTag":"[^"]*"' | sed 's/.*:"\(.*\)"/\1/' || true)"
  if [ "$running_tag" != "$EXPECTED_TAG" ]; then
    echo "[verify] FAILED: running backend reports image tag '$running_tag', expected '$EXPECTED_TAG'"
    exit 1
  fi
  echo "[verify] running backend image tag: $running_tag"
fi

echo "[verify] Deployment verified successfully"
