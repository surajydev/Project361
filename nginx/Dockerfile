# Reverse proxy image. The Compose config is baked in so the stack needs no
# bind mounts (works when Docker is driven from a Jenkins container, too).
# In Swarm, nginx.swarm.conf is supplied as a Docker config and overrides it.
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.28-alpine
FROM ${NGINX_IMAGE}
COPY nginx.conf /etc/nginx/nginx.conf
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/nginx-health || exit 1
