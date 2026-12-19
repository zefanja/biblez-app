#!/bin/sh
# Starts the BibleZ server on Uberspace (from ~/biblez/current, see docs/UBERSPACE.md).
# The process manager (systemd user service biblez.service) runs this script.
# Settings: ~/biblez/biblez.env (KEY=value lines, read on every start).
set -eu
APP_HOME="${BIBLEZ_HOME:-$HOME/biblez}"
cd "$APP_HOME/current"
if [ -f "$APP_HOME/biblez.env" ]; then
  set -a
  . "$APP_HOME/biblez.env"
  set +a
fi
export NODE_ENV=production
export PORT="${PORT:-3000}"
export BIBLEZ_DB="${BIBLEZ_DB:-$APP_HOME/data/biblez.db}"
export BIBLEZ_WEB_DIR="${BIBLEZ_WEB_DIR:-$APP_HOME/current/web}"
export NODE_OPTIONS="--disable-warning=ExperimentalWarning ${NODE_OPTIONS:-}"
exec node main.js
