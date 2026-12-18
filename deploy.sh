#!/usr/bin/env bash
# Copy site/ to general-server (mike@pifinder.eu = 167.86.94.47).
#
# Caddy serves the files from /var/www/builds.pifinder.eu. See
# machines/general-server/caddy-service.nix in mrosseel/nixos-config. A
# systemd.tmpfiles rule there makes the web root, owned by mike, so this rsync
# needs no remote sudo. Caddy gets the TLS certificate on the first request.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER="${DEPLOY_SERVER:-mike@pifinder.eu}"
REMOTE_WEB="${DEPLOY_ROOT:-/var/www/builds.pifinder.eu}"
LOCAL_SITE="$SCRIPT_DIR/site"

if ! ssh "$SERVER" "test -d '${REMOTE_WEB}'"; then
  echo "error: ${REMOTE_WEB} does not exist on ${SERVER}." >&2
  echo "The caddy-service.nix vhost and tmpfiles rule need a nixos-rebuild switch first." >&2
  exit 1
fi

echo "==> Deploying to ${SERVER}:${REMOTE_WEB}/"
# data/ holds prs.json and docs/ holds the PR docs previews. A timer on the
# server writes both. --delete leaves an excluded path alone.
rsync -avz --delete --exclude /data/ --exclude /docs/ "$LOCAL_SITE/" "${SERVER}:${REMOTE_WEB}/"

echo "==> Done: https://builds.pifinder.eu"
