#!/usr/bin/env bash
# Runs on the server as root (deploy/deploy.sh sends it). Builds the release that deploy.sh
# unpacked, switches to it, and goes back to the previous release if the new one isn't healthy.
set -euo pipefail

SHA=$1
BASE=/var/www/Projects/melody
REL=$BASE/releases/$SHA
ENV_FILE=/etc/sites/melody.env

cd "$REL"
echo "== npm ci"
npm ci --no-audit --no-fund --loglevel=error

echo "== build website"
# Only the public API address goes into the browser bundle, never the env file's secrets. It must not be
# empty: the website would take its /api for the sample one and hide song search and the own-voice card.
API_URL=$(grep -E '^NEXT_PUBLIC_API_URL=' "$ENV_FILE" | cut -d= -f2- || true)
NEXT_PUBLIC_API_URL="${API_URL:-https://melody.aashita.ai}" NEXT_TELEMETRY_DISABLED=1 npm run build -w web
chown -R s-melody:s-melody "$REL/apps/web/.next"

echo "== tools"
bash "$REL/deploy/tools-setup.sh" || echo "!! tools setup failed: song search may not work"

echo "== stem split (CPU)"
# A failed split setup does not stop the deploy: songs then need the GPU PC, as before.
bash "$REL/deploy/split-setup.sh" "$REL" || echo "!! split setup failed: melody-split keeps its old venv/unit"

PREV=$(readlink "$BASE/current" 2>/dev/null || true)
switch_to() {
  ln -sfn "$1" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
  systemctl restart melody-api melody-web
  if systemctl cat melody-split >/dev/null 2>&1; then
    systemctl restart melody-split || echo "!! melody-split did not restart"
  fi
}

# The split only warns: the site is live without it (songs then need the GPU PC).
split_healthy() {
  for _ in $(seq 1 30); do
    if curl -fs http://127.0.0.1:4262/health 2>/dev/null | grep -q '"status": *"ok"'; then echo "== split: ok"; return 0; fi
    sleep 2
  done
  echo "!! split: 127.0.0.1:4262/health is not ok"
  journalctl -u melody-split -n 20 --no-pager || true
}

healthy() {
  for _ in $(seq 1 30); do
    if curl -fs -o /dev/null http://127.0.0.1:8040/health && curl -fs -o /dev/null http://127.0.0.1:3040/; then return 0; fi
    sleep 2
  done
  return 1
}

echo "== switch to $SHA"
switch_to "$REL"
if healthy; then
  echo "== live: $SHA"
  split_healthy
  # keep the 3 newest releases
  ls -1dt "$BASE"/releases/*/ | tail -n +4 | xargs -r rm -rf --
else
  echo "!! $SHA is not healthy"
  journalctl -u melody-api -u melody-web -n 40 --no-pager || true
  if [ -n "$PREV" ] && [ "$PREV" != "$REL" ]; then
    echo "== back to $(basename "$PREV")"
    switch_to "$PREV"
  fi
  exit 1
fi
