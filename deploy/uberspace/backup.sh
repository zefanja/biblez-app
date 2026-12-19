#!/bin/sh
# Consistent copy of the BibleZ database while the server runs (VACUUM INTO).
#   backup.sh                    → ~/biblez/data/backups/daily-<weekday 1-7>.db (biblez-backup.timer)
#   backup.sh before-<release>   → ~/biblez/data/backups/before-<release>.db (deploy script)
set -eu
APP_HOME="${BIBLEZ_HOME:-$HOME/biblez}"
DB="$APP_HOME/data/biblez.db"
[ -f "$DB" ] || { echo "no database at $DB yet"; exit 0; }
mkdir -p "$APP_HOME/data/backups"
OUT="$APP_HOME/data/backups/${1:-daily-$(date +%u)}.db"
rm -f "$OUT"
node -e 'new (require("node:sqlite").DatabaseSync)(process.argv[1]).exec(`VACUUM INTO '"'"'${process.argv[2].replaceAll("'"'"'", "'"''"'")}'"'"'`)' "$DB" "$OUT" 2>/dev/null
echo "backup: $OUT"
