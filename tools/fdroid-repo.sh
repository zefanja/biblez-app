#!/bin/sh
# Builds a static F-Droid repository (index signed with the repo key) from release APKs.
# The result is a plain folder that any static web host can serve (GitHub Pages here).
#
# Usage: sh tools/fdroid-repo.sh <dir with APKs> <output dir>
# Needs: fdroidserver (pip install fdroidserver), keytool; apksigner from the Android SDK
#        (found via ANDROID_HOME or PATH).
# Environment:
#   FDROID_REPO_URL        public URL of the repo, ending in /repo
#   FDROID_KEYSTORE        path to the repo signing keystore (PKCS12)
#   FDROID_KEYSTORE_PASS   its password
#   FDROID_KEY_ALIAS       alias of the key in it
#   FDROID_KEY_PASS        key password (default: FDROID_KEYSTORE_PASS)
# The repo key signs only the index. It is not the app signing key.
set -eu
APKS="$1"
OUT="$2"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_ID=de.biblez.app
: "${FDROID_REPO_URL:?}" "${FDROID_KEYSTORE:?}" "${FDROID_KEYSTORE_PASS:?}" "${FDROID_KEY_ALIAS:?}"
FDROID_KEY_PASS="${FDROID_KEY_PASS:-$FDROID_KEYSTORE_PASS}"
case "$FDROID_REPO_URL" in */repo) ;; *) echo "FDROID_REPO_URL must end in /repo"; exit 1 ;; esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/repo" "$WORK/metadata/$APP_ID"

# APKs: release builds only
n=0
for apk in "$APKS"/*.apk; do
  [ -e "$apk" ] || continue
  cp "$apk" "$WORK/repo/"
  n=$((n + 1))
done
[ "$n" -gt 0 ] || { echo "No APKs in $APKS"; exit 1; }

# Metadata: summary and links here, texts, icon and screenshots from fastlane/ (same as the stores)
cat > "$WORK/metadata/$APP_ID.yml" <<EOF
Categories:
  - Religion
  - Science & Education
License: MIT
AuthorName: zefanja
WebSite: https://github.com/zefanja/biblez-app
SourceCode: https://github.com/zefanja/biblez-app
IssueTracker: https://github.com/zefanja/biblez-app/issues
Changelog: https://github.com/zefanja/biblez-app/releases
AutoName: BibleZ
EOF
for dir in "$ROOT"/fastlane/metadata/android/*/; do
  cp -R "$dir" "$WORK/metadata/$APP_ID/$(basename "$dir")"
done

# Repo configuration (written to the temp dir only; passwords never touch the output)
cp "$ROOT/fastlane/metadata/android/en-US/images/icon.png" "$WORK/repo-icon.png"
SDK_LINE=""
[ -n "${ANDROID_HOME:-}" ] && SDK_LINE="sdk_path: $ANDROID_HOME"
umask 077
cat > "$WORK/config.yml" <<EOF
repo_url: $FDROID_REPO_URL
repo_name: BibleZ
repo_description: >-
  Official F-Droid repository of BibleZ, an app to memorize Bible verses with spaced
  repetition. The APKs are the signed releases from github.com/zefanja/biblez-app.
repo_icon: repo-icon.png
archive_older: 0
keystore: $FDROID_KEYSTORE
keystorepass: $FDROID_KEYSTORE_PASS
keypass: $FDROID_KEY_PASS
repo_keyalias: $FDROID_KEY_ALIAS
$SDK_LINE
EOF
umask 022

(cd "$WORK" && fdroid update --pretty)

# Output: repo/ plus a start page that forwards to the generated repo page (QR code, link)
rm -rf "$OUT"
mkdir -p "$OUT"
cp -R "$WORK/repo" "$OUT/repo"
FP=$(keytool -list -v -keystore "$FDROID_KEYSTORE" -storepass "$FDROID_KEYSTORE_PASS" -alias "$FDROID_KEY_ALIAS" \
  | sed -n 's/.*SHA256: *//p' | tr -d ':' | tr 'A-F' 'a-f')
cat > "$OUT/index.html" <<EOF
<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>BibleZ – F-Droid-Repository</title>
<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;line-height:1.5}
a.btn{display:inline-block;padding:.8rem 1.2rem;border-radius:12px;background:#2c6a63;color:#fff;text-decoration:none;font-weight:600}
code{word-break:break-all;background:#f1efe9;padding:.1rem .3rem;border-radius:4px}</style></head>
<body>
<h1>BibleZ – F-Droid-Repository</h1>
<p>Auf dem Android-Gerät mit installiertem F-Droid (oder Droid-ify, Neo Store) antippen:</p>
<p><a class="btn" href="fdroidrepos://${FDROID_REPO_URL#https://}?fingerprint=$FP">Repository hinzufügen</a></p>
<p>Oder in F-Droid unter <em>Einstellungen → Paketquellen → +</em> diese Adresse eintragen:<br>
<code>$FDROID_REPO_URL?fingerprint=$FP</code></p>
<p><a href="repo/index.html">QR-Code und App-Liste</a> · <a href="https://github.com/zefanja/biblez-app">Quellcode</a></p>
<p lang="en"><small>English: tap “Repository hinzufügen” on an Android device with F-Droid, or add the address above under Settings → Repositories.</small></p>
</body></html>
EOF
touch "$OUT/.nojekyll"
echo "Repo built in $OUT ($n APK(s)), fingerprint $FP"
