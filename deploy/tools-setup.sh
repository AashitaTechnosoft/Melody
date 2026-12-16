#!/usr/bin/env bash
# Installs the command-line tools the API runs on the Melody server. Run as root by release.sh on
# every deploy; a failure only warns (song search then answers that it could not start yt-dlp).
#
# yt-dlp: the standalone release binary in /usr/local/bin (apt's is too old for YouTube), checked
# against the release's SHA2-256SUMS, fetched again when it is over a week old because YouTube
# changes often and old versions stop finding songs.
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

BIN=/usr/local/bin/yt-dlp
URL=https://github.com/yt-dlp/yt-dlp/releases/latest/download
if [ -x "$BIN" ] && [ -z "$(find "$BIN" -mtime +7 2>/dev/null)" ]; then
  echo "== tools: yt-dlp $("$BIN" --version)"
  exit 0
fi
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
curl -fsSL --max-time 120 -o "$TMP/yt-dlp_linux" "$URL/yt-dlp_linux"
curl -fsSL --max-time 30 -o "$TMP/SHA2-256SUMS" "$URL/SHA2-256SUMS"
(cd "$TMP" && grep ' yt-dlp_linux$' SHA2-256SUMS | sha256sum -c --quiet -)
install -m 755 "$TMP/yt-dlp_linux" "$BIN"
echo "== tools: yt-dlp $("$BIN" --version) installed"
