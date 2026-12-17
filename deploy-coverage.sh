#!/usr/bin/env bash
# Get the coverage data from GitHub and copy it to general-server.
#
# collect-coverage.py writes site/data/coverage.json and
# site/data/coverage-html/. This script copies only those two to data/ on the
# server, because a timer on the server writes the other files in data/.
# deploy.sh copies the page itself.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER="${DEPLOY_SERVER:-mike@pifinder.eu}"
REMOTE_DATA="${DEPLOY_ROOT:-/var/www/builds.pifinder.eu}/data"
LOCAL_DATA="$SCRIPT_DIR/site/data"

"$SCRIPT_DIR/collect-coverage.py"

echo "==> Copying the coverage data to ${SERVER}:${REMOTE_DATA}/"
rsync -az --delete "$LOCAL_DATA/coverage-html/" "${SERVER}:${REMOTE_DATA}/coverage-html/"
rsync -az "$LOCAL_DATA/coverage.json" "${SERVER}:${REMOTE_DATA}/coverage.json"

echo "==> Done: https://builds.pifinder.eu/coverage.html"
