#!/usr/bin/env bash
# Deploy a branch, tag or commit on the server: pull, rebuild, restart, wait for /health.
# Migrations run automatically when the API container starts.
#
#   ./scripts/deploy.sh               # the current branch, latest commit
#   ./scripts/deploy.sh main          # a branch
#   ./scripts/deploy.sh v1.2.0        # a tag or commit (rollback: pass the previous one)
set -euo pipefail
cd "$(dirname "$0")/.."

REF="${1:-$(git rev-parse --abbrev-ref HEAD)}"
PREVIOUS="$(git rev-parse --short HEAD)"

echo "→ Fetching ${REF}"
git fetch --tags origin
if git show-ref --verify --quiet "refs/remotes/origin/${REF}"; then
  git checkout "${REF}"
  git pull --ff-only origin "${REF}"
else
  git checkout --detach "${REF}"
fi
CURRENT="$(git rev-parse --short HEAD)"
echo "→ ${PREVIOUS} → ${CURRENT}"

echo "→ Building and restarting containers"
docker compose up -d --build

PORT="$(grep -E '^API_PORT=' .env | cut -d= -f2 || true)"
PORT="${PORT:-4300}"
echo "→ Waiting for the API on 127.0.0.1:${PORT}"
for _ in $(seq 1 45); do
  if curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
    echo "✔ Healthy at ${CURRENT}. To roll back: ./scripts/deploy.sh ${PREVIOUS}"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 2
done

echo "✘ The API did not become healthy. Recent logs:"
docker compose logs --tail 80 api
echo "Roll back with: ./scripts/deploy.sh ${PREVIOUS}"
exit 1
