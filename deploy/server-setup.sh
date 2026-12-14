#!/usr/bin/env bash
# One-time setup of Melody on aashita-general (run as root on the server; safe to run again).
#   tar -c deploy | ssh aashita-general-root 'd=$(mktemp -d) && tar -x -C $d && bash $d/deploy/server-setup.sh'
# Makes the s-melody user, /var/www/Projects/melody, the Postgres database, /etc/sites/melody.env
# (never overwritten once it exists) and the two systemd units. nginx + HTTPS: see deploy/README.md.
# The third unit, melody-split.service (CPU stem split), is installed by deploy/split-setup.sh,
# which release.sh runs on every deploy.
set -euo pipefail

BASE=/var/www/Projects/melody
ENV_FILE=/etc/sites/melody.env

id s-melody >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --shell /usr/sbin/nologin s-melody
install -d -o root -g root -m 755 "$BASE" "$BASE/releases"
install -d -o s-melody -g s-melody -m 750 "$BASE/data" "$BASE/data/uploads"
install -d -o root -g root -m 755 /etc/sites

if [ ! -f "$ENV_FILE" ]; then
  PW=$(openssl rand -hex 24)
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'melody') THEN CREATE ROLE melody LOGIN; END IF;
END \$\$;
ALTER ROLE melody PASSWORD '$PW';
SQL
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname = 'melody'" | grep -q 1 \
    || sudo -u postgres createdb -O melody melody

  umask 077
  cat > "$ENV_FILE" <<ENV
# Melody API (melody-api.service). Change a value, then: systemctl restart melody-api
# NEXT_PUBLIC_API_URL is read by the website build: change it, then redeploy (deploy/deploy.sh).
NODE_ENV=production
HOST=127.0.0.1
PORT=8040
PUBLIC_BASE_URL=https://melody.aashita.ai
PUBLIC_SERVER=1
DATABASE_URL=postgres://melody:$PW@127.0.0.1:5432/melody
STORAGE=local
STORAGE_DIR=$BASE/data/uploads
MAX_AUDIO_MB=20
SEED_DEMO_DATA=1
BILLING_ENABLED=0
# YouTube catalog songs are for private testing only: keep off on the public site.
CATALOG_ENABLED=0

# Free sample mode until keys are added (see deploy/README.md).
AI_MODE=mock
AI_PROVIDER=anthropic
MUSIC_PROVIDER=mock
NEXT_PUBLIC_API_URL=
ENV
  chmod 600 "$ENV_FILE"
  echo "created $ENV_FILE and database melody"
else
  echo "$ENV_FILE exists: left as it is"
fi

SRC=$(dirname "$0")
install -m 755 "$SRC/git-deploy.sh" "$BASE/git-deploy.sh"

if [ -f "$SRC/systemd/melody-api.service" ]; then
  install -m 644 "$SRC/systemd/melody-api.service" "$SRC/systemd/melody-web.service" /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable melody-api melody-web >/dev/null
  echo "systemd units installed"
fi
