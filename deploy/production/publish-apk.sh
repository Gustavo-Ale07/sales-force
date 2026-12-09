#!/usr/bin/env bash
# Publishes the production Android APK into the production downloads folder, ON THE VPS (no file is copied from a
# workstation). Run as the deploy user:
#
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- <APK_URL> <SHA256> <VERSION_NAME> <VERSION_CODE>' < deploy/production/publish-apk.sh
#
# 1. The VPS itself downloads the APK from the EAS build artifact URL (https only, size-limited, no redirect to http).
# 2. The SHA-256 of the downloaded file must equal the one recorded for the build (<SHA256>); otherwise nothing is published.
# 3. scripts/publish-android.mjs (stdlib only, run inside the already built server image) writes force-production-<code>.apk,
#    downloads.json and latest-production.json atomically into /opt/force-production/downloads (what nginx serves).
# No secret is involved: the artifact URL and the checksum are public build facts.
set -euo pipefail

URL="${1:?APK URL}"
EXPECTED="${2:?expected SHA-256}"
VERSION_NAME="${3:?version name}"
VERSION_CODE="${4:?version code}"

case "$URL" in https://expo.dev/artifacts/eas/*.apk) ;; *) echo "publish-apk: URL must be an https://expo.dev/artifacts/eas/*.apk artifact." >&2; exit 1 ;; esac
case "$EXPECTED" in *[!0-9a-f]*|"") echo "publish-apk: SHA-256 must be lowercase hex." >&2; exit 1 ;; esac
[ "${#EXPECTED}" -eq 64 ] || { echo "publish-apk: SHA-256 must have 64 hex characters." >&2; exit 1; }

ROOT=/opt/force-production
OUT="$ROOT/downloads"
WORK="$(mktemp -d "$ROOT/.apk-XXXXXX")"
trap 'rm -rf -- "$WORK"' EXIT
mkdir -p "$OUT"
# Public download content (no secret): the web container runs as an unprivileged user and must be able to read the folder.
chmod 755 "$OUT"

curl -fsSL --proto '=https' --proto-redir '=https' --max-filesize 314572800 --max-time 600 -o "$WORK/app.apk" "$URL"
ACTUAL="$(sha256sum "$WORK/app.apk" | cut -d' ' -f1)"
if [ "$ACTUAL" != "$EXPECTED" ]; then
  echo "publish-apk: SHA-256 mismatch; nothing published." >&2
  exit 1
fi
echo "publish-apk: SHA-256 matches the build ($ACTUAL)."

# The image of the running production API (the release sets SERVER_IMAGE per deploy; compose.env only holds a placeholder).
IMAGE="$(docker inspect --format '{{.Config.Image}}' salesforce-production-api-1)"
[ -n "$IMAGE" ] || { echo "publish-apk: the production API container is not running." >&2; exit 1; }
SHA_STATE="$(sed -n 's/^DEPLOYED_SHA=//p' "$ROOT/repo/logs/deployed.state" 2>/dev/null | head -n1 || true)"

docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
  --user "$(id -u):$(id -g)" \
  -v "$ROOT/repo/scripts/publish-android.mjs:/app/publish-android.mjs:ro" \
  -v "$WORK:/in:ro" -v "$OUT:/out" \
  --entrypoint node "$IMAGE" /app/publish-android.mjs \
  --apk /in/app.apk --version-name "$VERSION_NAME" --version-code "$VERSION_CODE" \
  --channel production --label "Force (Android)" --out /out

chmod 644 "$OUT"/*.apk "$OUT"/*.json
echo "publish-apk: published version $VERSION_NAME (code $VERSION_CODE) ${SHA_STATE:+(release $SHA_STATE)}"
ls -l "$OUT"
