#!/bin/sh
# Consistent copy of the BibleZ databases while the server runs (VACUUM INTO).
#   backup.sh                    → ~/biblez/data/backups/daily-<weekday 1-7>.db (biblez-backup.timer)
#   backup.sh before-<release>   → ~/biblez/data/backups/before-<release>.db (deploy script)
# Churches of a multi-church server (BIBLEZ_TENANTS_DIR=$HOME/biblez/data/tenants) go to
# ~/biblez/data/backups/tenants/<church>-<same suffix>.db.
# Afterwards copies of these names older than 7 days are deleted, so that deleted accounts and
# removed churches don't live on in them. Only after a successful copy; other files stay.
set -eu
APP_HOME="${BIBLEZ_HOME:-$HOME/biblez}"
DB="$APP_HOME/data/biblez.db"
TENANTS="${BIBLEZ_TENANTS_DIR:-$APP_HOME/data/tenants}"
SUFFIX="${1:-daily-$(date +%u)}"
COPIED=""

copy() {
  rm -f "$2"
  node -e 'new (require("node:sqlite").DatabaseSync)(process.argv[1]).exec(`VACUUM INTO '"'"'${process.argv[2].replaceAll("'"'"'", "'"''"'")}'"'"'`)' "$1" "$2" 2>/dev/null
  echo "backup: $2"
  COPIED=1
}

# folder: deletes this script's own copies in it that are at least 7 days old
expire() {
  [ -d "$1" ] || return 0
  find "$1" -maxdepth 1 -type f \( -name 'before-*.db' -o -name '*-before-*.db' -o -name 'daily-[1-7].db' -o -name '*-daily-[1-7].db' \) \
    -mtime +6 -print -exec rm -f {} + | sed 's/^/expired: /'
}

mkdir -p "$APP_HOME/data/backups"
if [ -f "$DB" ]; then
  copy "$DB" "$APP_HOME/data/backups/$SUFFIX.db"
  expire "$APP_HOME/data/backups"
else
  echo "no database at $DB yet"
fi

if [ -d "$TENANTS" ]; then
  for f in "$TENANTS"/*.db; do
    [ -f "$f" ] || continue
    mkdir -p "$APP_HOME/data/backups/tenants"
    copy "$f" "$APP_HOME/data/backups/tenants/$(basename "$f" .db)-$SUFFIX.db"
  done
fi
if [ -n "$COPIED" ]; then expire "$APP_HOME/data/backups/tenants"; fi
