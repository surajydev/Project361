#!/bin/bash
# EC2 user data for Amazon Linux 2023: installs Docker, the Compose plugin and git.
# Paste into "Advanced details -> User data" when launching the instance.
# It does NOT deploy the app (secrets must not be put in user data); follow
# docs/AWS_DEPLOYMENT.md after the instance is up.
set -euxo pipefail
dnf update -y
dnf install -y docker git
systemctl enable --now docker
usermod -aG docker ec2-user

# Docker Compose v2 plugin
COMPOSE_VERSION=v2.39.1
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-$(uname -m)" \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# CloudWatch agent (configure later with scripts/cloudwatch-agent-config.json)
dnf install -y amazon-cloudwatch-agent || true
# The agent runs as "cwagent"; system logs such as /var/log/cloud-init-output.log
# are root:adm 0640, so cwagent needs the adm group to read and ship them.
usermod -aG adm cwagent || true
