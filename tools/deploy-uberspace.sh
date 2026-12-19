#!/usr/bin/env bash
# Builds BibleZ (web app + dashboard + account server) and deploys it to an Uberspace.
# See docs/UBERSPACE.md. Settings: deploy/uberspace/deploy.env (from deploy.env.example).
#
#   pnpm uberspace:deploy               build, upload, switch, restart, health check
#   pnpm uberspace:deploy --build-only  only build the release into .out/uberspace/release
#   pnpm uberspace:deploy --rollback    switch back to the previous release and restart
#
# On the Uberspace (~/$UBERSPACE_DIR):
#   releases/<time>-<commit>/  one folder per deployment (main.js, cli.js, admin/, web/, run.sh, backup.sh)
#   current -> releases/…      the running release
#   data/biblez.db             accounts and synced data (never touched by a deployment)
#   data/backups/              copy of the database before each switch (and daily, biblez-backup.timer)
#   biblez.env                 settings (see deploy/uberspace/biblez.env.example)
set -euo pipefail

trap 'echo "deploy: stopped at line $LINENO: $BASH_COMMAND" >&2' ERR
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
MODE="deploy"
case "${1:-}" in
  "") ;;
  --build-only) MODE="build" ;;
  --rollback) MODE="rollback" ;;
  *) echo "usage: $0 [--build-only|--rollback]" >&2; exit 2 ;;
esac

CONF="$ROOT/deploy/uberspace/deploy.env"
if [ -f "$CONF" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$CONF"
  set +a
fi
UBERSPACE_DIR="${UBERSPACE_DIR:-biblez}"
UBERSPACE_PORT="${UBERSPACE_PORT:-3000}"
UBERSPACE_KEEP="${UBERSPACE_KEEP:-5}"
UBERSPACE_RESTART="${UBERSPACE_RESTART:-systemctl --user restart biblez}"

need_host() {
  if [ -z "${UBERSPACE_HOST:-}" ]; then
    echo "UBERSPACE_HOST is missing: copy deploy/uberspace/deploy.env.example to deploy/uberspace/deploy.env" >&2
    exit 1
  fi
}

# Runs on the Uberspace: restart, then wait for /api/health.
restart_remote() {
  # shellcheck disable=SC2087
  ssh "$UBERSPACE_HOST" bash -s <<EOF
set -euo pipefail
trap 'echo "deploy: failed on the Uberspace (line \$LINENO: \$BASH_COMMAND)" >&2' ERR
cd ~/"$UBERSPACE_DIR"
if [ -n "$UBERSPACE_RESTART" ]; then
  $UBERSPACE_RESTART || { echo "restart failed: is the service set up? (docs/UBERSPACE.md, step 5)" >&2; exit 1; }
else
  echo "UBERSPACE_RESTART is not set: restart the service yourself." >&2
  exit 0
fi
for i in \$(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$UBERSPACE_PORT/api/health" >/dev/null 2>&1; then
    echo "health check ok: \$(readlink current)"
    exit 0
  fi
  sleep 1
done
echo "health check failed: see the service log (and --rollback)" >&2
exit 1
EOF
}

if [ "$MODE" = "rollback" ]; then
  need_host
  # shellcheck disable=SC2087
  ssh "$UBERSPACE_HOST" bash -s <<EOF
set -euo pipefail
trap 'echo "deploy: failed on the Uberspace (line \$LINENO: \$BASH_COMMAND)" >&2' ERR
cd ~/"$UBERSPACE_DIR"
cur="\$(basename "\$(readlink current)")"
prev="\$(ls -1 releases | sort | { grep -B1 -x "\$cur" || true; } | head -n1)"
if [ -z "\$prev" ] || [ "\$prev" = "\$cur" ]; then echo "no earlier release than \$cur" >&2; exit 1; fi
ln -sfn "releases/\$prev" current.new && mv -T current.new current
echo "switched back: \$cur -> \$prev"
echo "Note: if \$cur migrated the database, restore the matching copy from data/backups/." >&2
EOF
  restart_remote
  exit 0
fi

# ---------------------------------------------------------------- build
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "warning: uncommitted changes are deployed too" >&2
fi
COMMIT="$(git rev-parse --short HEAD)"
NAME="$(date -u +%Y%m%d-%H%M%S)-$COMMIT"
OUT="$ROOT/.out/uberspace/release"

pnpm install --frozen-lockfile
pnpm bibles
pnpm --filter @biblez/client build
pnpm --filter @biblez/admin build
pnpm --filter @biblez/server build

rm -rf "$OUT"
mkdir -p "$OUT"
# the server is bundled into one file per entry point (no node_modules; SQLite is built into Node)
cp apps/server/dist/main.js apps/server/dist/cli.js "$OUT/"
cp -R apps/admin/dist "$OUT/admin"
cp -R apps/client/dist "$OUT/web"
cp deploy/uberspace/run.sh deploy/uberspace/backup.sh "$OUT/"
chmod +x "$OUT/run.sh" "$OUT/backup.sh"
printf '%s\n' "$NAME" >"$OUT/RELEASE"
echo "release built: $OUT ($NAME)"
[ "$MODE" = "build" ] && exit 0

# ---------------------------------------------------------------- upload + switch
need_host
REMOTE="$UBERSPACE_DIR/releases/$NAME"
# shellcheck disable=SC2087
ssh "$UBERSPACE_HOST" bash -s <<EOF
set -euo pipefail
trap 'echo "deploy: failed on the Uberspace (line \$LINENO: \$BASH_COMMAND)" >&2' ERR
v="\$(node -p 'process.versions.node' 2>/dev/null || echo 0)"
major="\${v%%.*}"; minor="\$(echo "\$v" | cut -d. -f2)"
if [ "\$major" -lt 22 ] || { [ "\$major" -eq 22 ] && [ "\$minor" -lt 5 ]; }; then
  echo "Node \$v on the Uberspace: BibleZ needs Node 22.5 or newer (node:sqlite), see docs/UBERSPACE.md" >&2
  exit 1
fi
mkdir -p ~/"$UBERSPACE_DIR"/{releases,data/backups}
[ -f ~/"$UBERSPACE_DIR"/biblez.env ] || echo "warning: ~/$UBERSPACE_DIR/biblez.env is missing (defaults are used)" >&2
EOF

# start from the previous release, so only changed files go over the wire
PREV="$(ssh "$UBERSPACE_HOST" "readlink ~/$UBERSPACE_DIR/current 2>/dev/null || true")"
rsync -az --delete ${PREV:+--link-dest="../$(basename "$PREV")"} "$OUT/" "$UBERSPACE_HOST:$REMOTE/"

# shellcheck disable=SC2087
ssh "$UBERSPACE_HOST" bash -s <<EOF
set -euo pipefail
trap 'echo "deploy: failed on the Uberspace (line \$LINENO: \$BASH_COMMAND)" >&2' ERR
cd ~/"$UBERSPACE_DIR"
# copy of the database before the new release can migrate it (consistent while it runs)
BIBLEZ_HOME=~/"$UBERSPACE_DIR" "releases/$NAME/backup.sh" "before-$NAME"
# (no copies yet on the first deployment: ls finds nothing, which is fine)
{ ls -1t data/backups/before-*.db 2>/dev/null || true; } | tail -n +$((UBERSPACE_KEEP + 1)) | xargs -r rm --
ln -sfn "releases/$NAME" current.new && mv -T current.new current
ls -1 releases | sort | head -n -"$UBERSPACE_KEEP" | while read -r old; do rm -rf "releases/\$old"; done
echo "switched to $NAME"
EOF

restart_remote
