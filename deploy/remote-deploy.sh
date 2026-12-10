#!/usr/bin/env bash
# Runs ON THE DROPLET as user "memepay", called by GitHub Actions after the release is unpacked.
# Usage: remote-deploy.sh <release-id>
set -euo pipefail

RELEASE_ID="$1"
APP_DIR="$HOME/app"
REL="$APP_DIR/releases/$RELEASE_ID"
ENV_FILE="$HOME/.env"
TOOLS="$HOME/tools"
KEEP=3

log() { echo "[deploy] $*"; }
health() { curl -fsS --max-time 3 "http://127.0.0.1:$1/api/health" >/dev/null 2>&1; }

[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE (see docs/DEPLOY.md)"; exit 1; }
set -a; . "$ENV_FILE"; set +a

# 1. Prisma CLI lives once in ~/tools (≈250 MB), reinstalled only when the version changes.
PRISMA_VERSION="$(cat "$REL/migrate/versions/prisma")"
DOTENV_VERSION="$(cat "$REL/migrate/versions/dotenv")"
INSTALLED="$(node -p "require('$TOOLS/node_modules/prisma/package.json').version" 2>/dev/null || true)"
if [ "$INSTALLED" != "$PRISMA_VERSION" ]; then
  log "installing prisma $PRISMA_VERSION into $TOOLS"
  mkdir -p "$TOOLS"
  [ -f "$TOOLS/package.json" ] || echo '{"private":true}' > "$TOOLS/package.json"
  (cd "$TOOLS" && npm install --omit=dev --no-audit --no-fund "prisma@$PRISMA_VERSION" "dotenv@$DOTENV_VERSION")
fi
ln -sfn "$TOOLS/node_modules" "$REL/migrate/node_modules"

# 2. Database migrations (only additive changes in an MVP; they run before the new code starts).
log "running migrations"
(cd "$REL/migrate" && node node_modules/prisma/build/index.js migrate deploy)

# 3. Smoke-test the new release on a spare port before switching traffic to it.
log "smoke test on :3201"
if health 3201; then echo "Port 3201 is already serving something; stop it and retry."; exit 1; fi
(cd "$REL/app" && PORT=3201 HOSTNAME=127.0.0.1 NODE_ENV=production exec node server.js >"$REL/smoke.log" 2>&1) &
SMOKE_PID=$!
ok=0
for _ in $(seq 1 30); do health 3201 && { ok=1; break; }; sleep 1; done
kill "$SMOKE_PID" 2>/dev/null || true; wait "$SMOKE_PID" 2>/dev/null || true
if [ "$ok" != 1 ]; then
  echo "New release failed health check (still serving the old one):"
  tail -50 "$REL/smoke.log"
  mv "$REL/smoke.log" "$APP_DIR/failed-$RELEASE_ID.log" && rm -rf "$REL"
  exit 1
fi

# 4. Switch the "current" symlink atomically and restart.
PREVIOUS="$(readlink -f "$APP_DIR/current" 2>/dev/null || true)"
ln -sfn "$REL" "$APP_DIR/current.tmp" && mv -Tf "$APP_DIR/current.tmp" "$APP_DIR/current"
sudo /usr/bin/systemctl restart memepay

ok=0
for _ in $(seq 1 30); do health 3200 && { ok=1; break; }; sleep 1; done
if [ "$ok" != 1 ]; then
  echo "Live health check failed."
  if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ]; then
    echo "Rolling back to $PREVIOUS"
    ln -sfn "$PREVIOUS" "$APP_DIR/current.tmp" && mv -Tf "$APP_DIR/current.tmp" "$APP_DIR/current"
    sudo /usr/bin/systemctl restart memepay
  fi
  exit 1
fi
# Remember what was live before, for deploy/rollback.sh.
if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$REL" ]; then echo "$PREVIOUS" > "$APP_DIR/previous"; fi

# 5. Keep the last $KEEP releases for rollback.
# Never delete the live release or the rollback target.
KEEP_PREV="$(cat "$APP_DIR/previous" 2>/dev/null || true)"
ls -1dt "$APP_DIR"/releases/*/ | sed 's#/$##' | tail -n +$((KEEP + 1)) | grep -vxF -e "$REL" -e "${KEEP_PREV:-$REL}" | xargs -r rm -rf || true
log "live: $RELEASE_ID"
