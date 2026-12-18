#!/bin/bash
# Logins with full access (everything of the manager and of the administrator, on the site and in the app). Runs ON the VPS as
# force-deploy; the logins are an argument (installation configuration, never in the repository):
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- production <logins>' < deploy/scripts/full-access-logins.sh
# Writes only FULL_ACCESS_LOGINS in that environment's compose.env (with a backup) and prints nothing from the file. An empty
# list removes the access of everybody. It takes effect when the api container is recreated (the next release).
set -eu
umask 077
ENVIRONMENT="${1:?usage: full-access-logins.sh staging|production <comma-separated logins>}"
LOGINS="${2?usage: full-access-logins.sh staging|production <comma-separated logins>}"
case "$ENVIRONMENT" in staging | production) ;; *) echo "environment must be staging or production" >&2; exit 2 ;; esac
[[ "$LOGINS" =~ ^[A-Za-z0-9._,@-]*$ ]] || { echo "invalid characters in the logins" >&2; exit 2; }
ENV_FILE="/opt/force-$ENVIRONMENT/config/compose.env"
[ -f "$ENV_FILE" ] || { echo "compose.env not found" >&2; exit 1; }
cp "$ENV_FILE" "$ENV_FILE.bak-fullaccess-$(date +%Y%m%d%H%M%S)"
KEPT="$(mktemp)"
trap 'rm -f "$KEPT"' EXIT
grep -v '^FULL_ACCESS_LOGINS=' "$ENV_FILE" > "$KEPT" || true
# A last line without a newline would be glued to the new key.
[ ! -s "$KEPT" ] || [ -z "$(tail -c1 "$KEPT")" ] || printf '\n' >> "$KEPT"
printf 'FULL_ACCESS_LOGINS=%s\n' "$LOGINS" >> "$KEPT"
cat "$KEPT" > "$ENV_FILE"
echo "full access logins set in $ENVIRONMENT"
