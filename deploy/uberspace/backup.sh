#!/bin/sh
# Consistent copy of the BibleZ databases while the server runs (VACUUM INTO).
#   backup.sh                    → ~/biblez/data/backups/daily-<weekday 1-7>.db (biblez-backup.timer)
#   backup.sh before-<release>   → ~/biblez/data/backups/before-<release>.db (deploy script)
# Churches of a multi-church server (BIBLEZ_TENANTS_DIR=$HOME/biblez/data/tenants) go to
# ~/biblez/data/backups/tenants/<church>-<same suffix>.db.
set -eu
APP_HOME="${BIBLEZ_HOME:-$HOME/biblez}"
DB="$APP_HOME/data/biblez.db"
TENANTS="${BIBLEZ_TENANTS_DIR:-$APP_HOME/data/tenants}"
SUFFIX="${1:-daily-$(date +%u)}"

copy() {
  rm -f "$2"
  node -e 'new (require("node:sqlite").DatabaseSync)(process.argv[1]).exec(`VACUUM INTO '"'"'${process.argv[2].replaceAll("'"'"'", "'"''"'")}'"'"'`)' "$1" "$2" 2>/dev/null
  echo "backup: $2"
}

mkdir -p "$APP_HOME/data/backups"
if [ -f "$DB" ]; then copy "$DB" "$APP_HOME/data/backups/$SUFFIX.db"; else echo "no database at $DB yet"; fi

if [ -d "$TENANTS" ]; then
  for f in "$TENANTS"/*.db; do
    [ -f "$f" ] || continue
    mkdir -p "$APP_HOME/data/backups/tenants"
    copy "$f" "$APP_HOME/data/backups/tenants/$(basename "$f" .db)-$SUFFIX.db"
  done
fi
