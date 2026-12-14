#!/usr/bin/env bash
# Sets up melody-split.service (the CPU stem split on 127.0.0.1:4262) on the Melody server.
# Run as root by release.sh on every deploy, with the new release's folder:
#   bash deploy/split-setup.sh /var/www/Projects/melody/releases/<sha>
# Safe to run again: the Python venv is built only when apps/stem-split/requirements-cpu.txt
# changes (about a minute, 1.5 GB), the unit is installed only when it changes. It does not start
# or restart the service: release.sh does that after switching to the new release.
set -euo pipefail
# git-deploy.sh's PATH has no sbin, where runuser is.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

REL=$1
BASE=/var/www/Projects/melody
DATA=$BASE/data
PY=/usr/local/bin/python3.12
REQ=$REL/apps/stem-split/requirements-cpu.txt
UNIT_SRC=$REL/deploy/systemd/melody-split.service
UNIT=/etc/systemd/system/melody-split.service
as_melody() { runuser -u s-melody -- env HOME="$BASE" PATH=/usr/local/bin:/usr/bin:/bin "$@"; }

install -d -o s-melody -g s-melody -m 750 "$DATA/split-out" "$DATA/torch" "$DATA/numba-cache"
install -d -o s-melody -g s-melody -m 755 "$BASE/split-venvs"

# One venv per requirements file, named by its hash; split-venv points at the live one.
HASH=$(sha256sum "$REQ" | cut -c1-12)
VENV=$BASE/split-venvs/$HASH
if [ ! -x "$VENV/bin/python" ] || [ ! -f "$VENV/.ok" ]; then
  echo "== split: build venv $HASH"
  rm -rf "$VENV"
  if ! { as_melody "$PY" -m venv "$VENV" &&
         as_melody "$VENV/bin/python" -m pip install -q --no-cache-dir --disable-pip-version-check -r "$REQ"; }; then
    rm -rf "$VENV"
    echo "!! split: venv build failed, the old one stays"
    exit 1
  fi
  as_melody touch "$VENV/.ok"
fi
if [ "$(readlink "$BASE/split-venv" 2>/dev/null)" != "$VENV" ]; then
  PREV=$(readlink "$BASE/split-venv" 2>/dev/null || true)
  ln -sfn "$VENV" "$BASE/split-venv.new" && mv -T "$BASE/split-venv.new" "$BASE/split-venv"
  echo "== split: venv $HASH is live"
  # Keep the new venv and the one the running service still uses until it restarts.
  for d in "$BASE"/split-venvs/*/; do
    d=${d%/}
    [ "$d" = "$VENV" ] || [ "$d" = "$PREV" ] || rm -rf -- "$d"
  done
fi

# The htdemucs weights (about 80 MB), so the service's first start does not download them.
if ! ls "$DATA"/torch/hub/checkpoints/955717e8-*.th >/dev/null 2>&1; then
  echo "== split: fetch htdemucs weights"
  as_melody env TORCH_HOME="$DATA/torch" timeout 600 "$VENV/bin/python" -c \
    "from demucs.pretrained import get_model; get_model('htdemucs')"
fi

if ! cmp -s "$UNIT_SRC" "$UNIT"; then
  install -m 644 "$UNIT_SRC" "$UNIT"
  systemctl daemon-reload
  echo "== split: unit installed"
fi
systemctl enable melody-split >/dev/null 2>&1 || systemctl enable melody-split
