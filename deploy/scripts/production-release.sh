#!/bin/bash
# Release de PRODUCAO em um comando, executada NA VPS como force-deploy:
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- <sha>' < deploy/scripts/production-release.sh
# Nao liga nenhuma escrita no Sankhya; nao usa overlays do Sandbox.
set -u
SHA="${1:?uso: production-release.sh <sha-completo>}"
case "$SHA" in *[!0-9a-f]*) echo "SHA invalido"; exit 2 ;; esac
export SF_TARGET_ENV=production
cd /opt/force-production/repo || exit 1
SF_RUN_DB_ROLES=1 deploy/scripts/deploy-staging.sh "$SHA" < /dev/null || { echo "DEPLOY FALHOU"; exit 1; }
sleep 15
curl -s -o /dev/null -w "ready=%{http_code}\n" "http://127.0.0.1:${SF_API_LOCAL_PORT:-23000}/api/v1/ready"
deploy/scripts/deploy-staging.sh --print-deployed-sha
