#!/usr/bin/env bash
# Deploys the Swarm stack on the multi-node EC2 cluster (run on the MANAGER).
#
#   ./scripts/aws/swarm-ec2-deploy.sh [image-tag]       deploy / update
#   ./scripts/aws/swarm-ec2-deploy.sh --remove          remove the stack
#
# Differences from scripts/swarm-deploy.sh (single host / Docker Desktop):
#  * images come from the cluster's private registry (127.0.0.1:5000), because
#    an image built on the manager does not exist on the workers;
#  * the stack is published on port 8080 so it can run next to the Compose
#    deployment on port 80 (APP_PORT from .env is deliberately NOT used);
#  * only the two database passwords are read from the env file (for secrets).
#
# The stack name must differ from the Compose project ("taskmgr"): the same
# name would reuse its networks and, worse, its database volume taskmgr_db_data.
#
# Env: ENV_FILE (default ~/taskmgr/.env), STACK (taskswarm), REGISTRY (127.0.0.1:5000),
#      SWARM_PORT (8080), SEED_DEMO_DATA (true).
set -euo pipefail
cd "$(dirname "$0")/../.."

STACK="${STACK:-taskswarm}"
REGISTRY="${REGISTRY:-127.0.0.1:5000}"
ENV_FILE="${ENV_FILE:-$HOME/taskmgr/.env}"

if [ "${1:-}" = "--remove" ]; then
  docker stack rm "$STACK"
  echo "Stack $STACK removal requested (secrets, registry and volumes kept)."
  exit 0
fi
TAG="${1:-${IMAGE_TAG:-}}"
[ -n "$TAG" ] || { echo "Usage: $0 <image-tag>   (e.g. 8-8db6344)"; exit 1; }

[ "$(docker info --format '{{.Swarm.ControlAvailable}}')" = "true" ] || { echo "Run this on a Swarm manager"; exit 1; }

# Database node label: MySQL is pinned to the node that holds its volume.
if ! docker node ls --filter node.label=taskmgr.db=true -q | grep -q .; then
  docker node update --label-add taskmgr.db=true "$(hostname)" >/dev/null
  echo "Labelled $(hostname) as the database node"
fi

# Private registry as a Swarm service. Thanks to the routing mesh,
# 127.0.0.1:5000 reaches it from every node (localhost needs no TLS).
if ! docker service inspect registry >/dev/null 2>&1; then
  docker service create --name registry --publish published=5000,target=5000 \
    --constraint node.role==manager \
    --mount type=volume,source=registry_data,target=/var/lib/registry \
    --detach=false registry:2 >/dev/null
  echo "Created registry service"
fi

# Push the locally built images (built by Jenkins on the manager) to the registry.
for s in backend frontend proxy; do
  docker image inspect "taskmgr-$s:$TAG" >/dev/null
  docker tag "taskmgr-$s:$TAG" "$REGISTRY/taskmgr-$s:$TAG"
  docker push -q "$REGISTRY/taskmgr-$s:$TAG" >/dev/null
done
echo "Images taskmgr-*:$TAG pushed to $REGISTRY"

# Secrets from the two DB passwords only (values are never printed).
read_env() { grep -E "^$1=" "$ENV_FILE" | head -n1 | cut -d= -f2-; }
create_secret() {
  docker secret inspect "$1" >/dev/null 2>&1 && return 0
  local v; v="$(read_env "$2")"
  [ -n "$v" ] || { echo "$2 is empty in $ENV_FILE"; exit 1; }
  printf '%s' "$v" | docker secret create "$1" - >/dev/null
  echo "Created secret $1"
}
create_secret taskmgr_db_password DB_PASSWORD
create_secret taskmgr_db_root_password DB_ROOT_PASSWORD

export BACKEND_IMAGE="$REGISTRY/taskmgr-backend" FRONTEND_IMAGE="$REGISTRY/taskmgr-frontend" PROXY_IMAGE="$REGISTRY/taskmgr-proxy"
export IMAGE_TAG="$TAG" APP_PORT="${SWARM_PORT:-8080}" SEED_DEMO_DATA="${SEED_DEMO_DATA:-true}"
export GIT_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)" DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker stack deploy -c swarm/docker-stack.yml "$STACK"
# Wait until every service has all its replicas running (max ~4 min).
for _ in $(seq 1 48); do
  if docker stack services "$STACK" --format '{{.Replicas}}' | awk -F'[/ ]' '$1!=$2{bad=1} END{exit bad}'; then break; fi
  sleep 5
done
docker stack services "$STACK"
echo
docker stack ps "$STACK" --filter desired-state=running --format 'table {{.Name}}\t{{.Node}}\t{{.CurrentState}}'
