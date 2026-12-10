#!/bin/bash
# EC2 user data for a Docker Swarm WORKER node (Amazon Linux 2023, t3.micro).
# Installs Docker only; the node joins the Swarm afterwards with the
# "docker swarm join" command printed by the manager (never put tokens here).
set -euxo pipefail
dnf install -y docker
systemctl enable --now docker
usermod -aG docker ec2-user

# 1 GB swap: a t3.micro has 1 GB RAM.
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=1024
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
