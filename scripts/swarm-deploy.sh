#!/usr/bin/env bash
# Deploys the Swarm stack from a Linux manager node (e.g. EC2).
# Usage:  ./scripts/swarm-deploy.sh            deploy / update
#         ./scripts/swarm-deploy.sh --remove   remove the stack
# Reads .env for image names/tags and creates the DB secrets if missing.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--remove" ]; then
  docker stack rm taskmgr
  echo "Stack removal requested (secrets and volume kept)."
  exit 0
fi

[ -f .env ] || { echo ".env not found (copy .env.example)"; exit 1; }
set -a; . ./.env; set +a

[ "$(docker info --format '{{.Swarm.LocalNodeState}}')" = "active" ] || { echo "Not a Swarm node. Run: docker swarm init"; exit 1; }
[ "$(docker info --format '{{.Swarm.ControlAvailable}}')" = "true" ] || { echo "Run this on a manager node"; exit 1; }

if ! docker node ls --filter node.label=taskmgr.db=true -q | grep -q .; then
  node="$(docker node ls --filter role=manager --format '{{.Hostname}}' | head -n1)"
  echo "Labelling $node as the database node (taskmgr.db=true)"
  docker node update --label-add taskmgr.db=true "$node" >/dev/null
fi

create_secret() {
  if ! docker secret inspect "$1" >/dev/null 2>&1; then
    [ -n "$2" ] || { echo "Empty value for secret $1"; exit 1; }
    printf '%s' "$2" | docker secret create "$1" - >/dev/null
    echo "Created secret $1"
  fi
}
create_secret taskmgr_db_password "${DB_PASSWORD:-}"
create_secret taskmgr_db_root_password "${DB_ROOT_PASSWORD:-}"

export IMAGE_TAG="${IMAGE_TAG:-local}"
export DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker stack deploy -c swarm/docker-stack.yml --with-registry-auth --detach=false taskmgr
docker stack services taskmgr
