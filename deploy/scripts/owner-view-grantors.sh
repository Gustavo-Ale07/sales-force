#!/bin/bash
# Who, besides the administrator, may release the owner view. Runs ON the VPS as force-deploy; the logins are an argument
# (installation configuration, never in the repository):
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- production <logins>' < deploy/scripts/owner-view-grantors.sh
# Writes only OWNER_VIEW_GRANTOR_LOGINS in that environment's compose.env (with a backup) and prints nothing from the file.
# It takes effect when the api container is recreated (the next release, or `sf-compose[-production].sh up -d --no-deps api`).
set -eu
umask 077
ENVIRONMENT="${1:?usage: owner-view-grantors.sh staging|production <comma-separated logins>}"
LOGINS="${2?usage: owner-view-grantors.sh staging|production <comma-separated logins>}"
case "$ENVIRONMENT" in staging | production) ;; *) echo "environment must be staging or production" >&2; exit 2 ;; esac
[[ "$LOGINS" =~ ^[A-Za-z0-9._,@-]*$ ]] || { echo "invalid characters in the logins" >&2; exit 2; }
ENV_FILE="/opt/force-$ENVIRONMENT/config/compose.env"
[ -f "$ENV_FILE" ] || { echo "compose.env not found" >&2; exit 1; }
cp "$ENV_FILE" "$ENV_FILE.bak-owner-$(date +%Y%m%d%H%M%S)"
if grep -q '^OWNER_VIEW_GRANTOR_LOGINS=' "$ENV_FILE"; then
  sed -i "s|^OWNER_VIEW_GRANTOR_LOGINS=.*|OWNER_VIEW_GRANTOR_LOGINS=$LOGINS|" "$ENV_FILE"
else
  # A last line without a newline would be glued to the new key.
  [ -z "$(tail -c1 "$ENV_FILE")" ] || printf '\n' >> "$ENV_FILE"
  printf 'OWNER_VIEW_GRANTOR_LOGINS=%s\n' "$LOGINS" >> "$ENV_FILE"
fi
echo "owner view grantors set in $ENVIRONMENT"
