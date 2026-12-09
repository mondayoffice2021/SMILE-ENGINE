#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PM2_NAME="${PM2_NAME:-mail-suite}"
LOCK_FILE="/tmp/${PM2_NAME}-autoupdate.lock"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

cd "$APP_DIR"

# Detect current branch (main / master)
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" = "HEAD" ] || [ -z "$BRANCH" ]; then
  BRANCH="main"
fi

git fetch origin "$BRANCH" --quiet

LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"

if [ "$LOCAL_SHA" = "$REMOTE_SHA" ]; then
  exit 0
fi

echo "[$(date -u '+%Y-%m-%d %H:%M:%S UTC')] New version detected ($LOCAL_SHA -> $REMOTE_SHA). Updating..."

PKG_CHANGED="$(git diff --name-only "$LOCAL_SHA" "$REMOTE_SHA" -- package.json package-lock.json || true)"

git pull --ff-only origin "$BRANCH"

if [ -n "$PKG_CHANGED" ] || [ ! -d node_modules ]; then
  npm install
fi

npm run build

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

if pm2 describe "$PM2_NAME" >/dev/null 2>&1; then
  pm2 restart "$PM2_NAME" --update-env
else
  pm2 start dist/server.cjs --name "$PM2_NAME"
fi

pm2 save

echo "[$(date -u '+%Y-%m-%d %H:%M:%S UTC')] Update complete ($REMOTE_SHA)."
