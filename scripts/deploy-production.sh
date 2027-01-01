#!/usr/bin/env bash
# Rebuild and restart the production Compose stack in the current deploy directory.
# Preserves .env, docker-compose.prod.yml, and named volumes.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

COMPOSE_ARGS=(-f docker-compose.yml)
if [[ -f docker-compose.prod.yml ]]; then
  COMPOSE_ARGS+=(-f docker-compose.prod.yml)
elif [[ -f docker-compose.production.yml ]]; then
  COMPOSE_ARGS+=(-f docker-compose.production.yml)
else
  echo "No production Compose overlay found (docker-compose.prod.yml or docker-compose.production.yml)." >&2
  exit 1
fi

if [[ ! -f .env ]]; then
  echo "Missing .env in ${ROOT_DIR}. Keep the existing production env file on the server." >&2
  exit 1
fi

# Keep the production frontend build on the China npm mirror and lockfile install.
if [[ -f frontend/Dockerfile ]]; then
  cat > frontend/Dockerfile <<'EOF'
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json /app/
RUN npm ci --registry=https://registry.npmmirror.com
COPY . /app
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
EOF
fi

echo "Validating Compose config..."
docker compose "${COMPOSE_ARGS[@]}" config --quiet

echo "Building and restarting services..."
docker compose "${COMPOSE_ARGS[@]}" up -d --build --remove-orphans

echo "Waiting for published web health..."
HEALTH_URL=""
for _ in $(seq 1 60); do
  WEB_PORT="$(docker compose "${COMPOSE_ARGS[@]}" port web 80 2>/dev/null | awk -F: '{print $NF}' | tr -d '[:space:]' || true)"
  if [[ -n "${WEB_PORT}" ]]; then
    HEALTH_URL="http://127.0.0.1:${WEB_PORT}/api/v1/health"
    if curl -fsS --max-time 5 "$HEALTH_URL" | grep -q '"status":"ok"'; then
      echo "Health check passed: ${HEALTH_URL}"
      docker compose "${COMPOSE_ARGS[@]}" ps
      exit 0
    fi
  fi
  sleep 5
done

echo "Health check failed after rebuild: ${HEALTH_URL:-web port not published}" >&2
docker compose "${COMPOSE_ARGS[@]}" ps >&2 || true
exit 1
