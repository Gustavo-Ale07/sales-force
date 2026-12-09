#!/bin/bash
# PROD-GL-7: liga ou desliga o cadastro e a edicao de cliente do Force no Sankhya de PRODUCAO. Executar NA VPS como force-deploy:
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- off' < deploy/scripts/production-customer-write.sh
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- on PROD-GL-7' < deploy/scripts/production-customer-write.sh
# Edita apenas as chaves de cliente em /opt/force-production/config/compose.env (com backup) e recria api + worker.
# Nunca toca pedido nem foto (foto segue desligada no compose).
set -eu
umask 077
ACTION="${1:?uso: production-customer-write.sh on PROD-GL-7 | off}"
ENV_FILE="${SF_COMPOSE_ENV_FILE:-/opt/force-production/config/compose.env}"
[ -f "$ENV_FILE" ] || { echo "compose.env nao encontrado"; exit 1; }
cp "$ENV_FILE" "$ENV_FILE.bak-customer-$(date +%Y%m%d%H%M%S)"

set_key() {
  key="$1"; val="$2"
  if grep -q "^${key}=" "$ENV_FILE"; then
    sed -i "s|^${key}=.*|${key}=${val}|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
  fi
}

case "$ACTION" in
  on)
    [ "${2:-}" = "PROD-GL-7" ] || { echo "para ligar: production-customer-write.sh on PROD-GL-7 (decisao PROD-GL-7 do dono)"; exit 2; }
    set_key SANKHYA_CUSTOMER_WRITE_ENABLED true
    set_key SANKHYA_CUSTOMER_WRITE_PROD_AUTH PROD-GL-7
    set_key SANKHYA_CUSTOMER_ORIGIN_FIELD AD_FORCEORIGEM
    set_key SANKHYA_CUSTOMER_PRICE_TABLE 5
    set_key ERP_CUSTOMER_ENQUEUE_ENABLED true
    set_key ERP_CUSTOMER_EDIT_ENABLED true
    set_key ERP_CUSTOMER_PRODUCTION_AUTHORIZED PROD-GL-7
    ;;
  off)
    set_key SANKHYA_CUSTOMER_WRITE_ENABLED false
    set_key SANKHYA_CUSTOMER_WRITE_PROD_AUTH ""
    set_key ERP_CUSTOMER_ENQUEUE_ENABLED false
    set_key ERP_CUSTOMER_EDIT_ENABLED false
    set_key ERP_CUSTOMER_PRODUCTION_AUTHORIZED ""
    ;;
  *) echo "uso: production-customer-write.sh on|off"; exit 2 ;;
esac

cd /opt/force-production/repo
bash deploy/scripts/sf-compose-production.sh up -d --no-deps api worker < /dev/null
echo "cadastro de cliente: $ACTION"
