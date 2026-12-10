#!/usr/bin/env bash
# Run on the droplet as "memepay": switch back to the release that was live before the last deploy.
# Running it twice swaps back again.
set -euo pipefail
APP_DIR="$HOME/app"
CURRENT="$(readlink -f "$APP_DIR/current")"
PREVIOUS="$(cat "$APP_DIR/previous" 2>/dev/null || true)"
[ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ] || { echo "No previous release recorded."; exit 1; }
ln -sfn "$PREVIOUS" "$APP_DIR/current.tmp" && mv -Tf "$APP_DIR/current.tmp" "$APP_DIR/current"
echo "$CURRENT" > "$APP_DIR/previous"
sudo /usr/bin/systemctl restart memepay
echo "Rolled back to $(basename "$PREVIOUS") (database migrations are not reverted)."
