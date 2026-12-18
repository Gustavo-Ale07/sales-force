#!/bin/bash
# State and city holidays of one installation. Runs ON the VPS as force-deploy; the list is an argument (installation
# configuration, never in the repository):
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- production "<list>"' < deploy/scripts/regional-holidays.sh
# The list: entries separated by ";", each MM-DD:Name or easter+N:Name (Corpus Christi is easter+60). An empty list leaves only
# the national holidays (computed by the application). Writes only REGIONAL_HOLIDAYS in that environment's compose.env (with a
# backup) and prints nothing from the file. It takes effect when the api and the worker are recreated (the next release).
set -eu
umask 077
ENVIRONMENT="${1:?usage: regional-holidays.sh staging|production <list>}"
LIST="${2?usage: regional-holidays.sh staging|production <list>}"
case "$ENVIRONMENT" in staging | production) ;; *) echo "environment must be staging or production" >&2; exit 2 ;; esac
# Nothing that could end the quotes, expand, or start a comment in the env file.
if printf '%s' "$LIST" | grep -q "[\"'\\\\\$\`#|&]"; then echo "invalid characters in the list" >&2; exit 2; fi
case "$LIST" in *$'\n'* | *$'\r'*) echo "the list must be one line" >&2; exit 2 ;; esac
ENV_FILE="/opt/force-$ENVIRONMENT/config/compose.env"
[ -f "$ENV_FILE" ] || { echo "compose.env not found" >&2; exit 1; }
cp "$ENV_FILE" "$ENV_FILE.bak-holidays-$(date +%Y%m%d%H%M%S)"
KEPT="$(mktemp)"
trap 'rm -f "$KEPT"' EXIT
grep -v '^REGIONAL_HOLIDAYS=' "$ENV_FILE" > "$KEPT" || true
# A last line without a newline would be glued to the new key.
[ ! -s "$KEPT" ] || [ -z "$(tail -c1 "$KEPT")" ] || printf '\n' >> "$KEPT"
printf "REGIONAL_HOLIDAYS='%s'\n" "$LIST" >> "$KEPT"
cat "$KEPT" > "$ENV_FILE"
echo "regional holidays set in $ENVIRONMENT"
