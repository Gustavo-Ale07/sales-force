#!/bin/bash
# PROD-GL-5: liga ou desliga o envio de pedidos do Force para o Sankhya de PRODUCAO. Executar NA VPS como force-deploy:
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- off' < deploy/scripts/production-order-write.sh
#   ssh REPLACE-SSH-ALIAS 'sudo -n -u force-deploy bash -s -- on PROD-GL-5' < deploy/scripts/production-order-write.sh
# Edita apenas as chaves de pedido em /opt/force-production/config/compose.env (com backup) e recria api + worker.
# Nunca toca cadastro de cliente nem foto (ficam desligados no compose).
set -eu
umask 077
ACTION="${1:?uso: production-order-write.sh on PROD-GL-5 | off}"
ENV_FILE="${SF_COMPOSE_ENV_FILE:-/opt/force-production/config/compose.env}"
[ -f "$ENV_FILE" ] || { echo "compose.env nao encontrado"; exit 1; }
cp "$ENV_FILE" "$ENV_FILE.bak-order-$(date +%Y%m%d%H%M%S)"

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
    [ "${2:-}" = "PROD-GL-5" ] || { echo "para ligar: production-order-write.sh on PROD-GL-5 (decisao PROD-GL-5 do dono)"; exit 2; }
    set_key SANKHYA_ORDER_WRITE_ENABLED true
    set_key SANKHYA_ORDER_WRITE_MODE live
    set_key SANKHYA_ORDER_WRITE_GATES_CLOSED 1
    set_key SANKHYA_ORDER_ORIGIN_FIELD AD_FORCEORIGEM
    set_key SANKHYA_ORDER_WRITE_PROD_AUTH PROD-GL-5
    set_key ERP_ORDER_ENQUEUE_ENABLED true
    set_key ERP_ORDER_PRODUCTION_AUTHORIZED PROD-GL-5
    ;;
  off)
    set_key SANKHYA_ORDER_WRITE_ENABLED false
    set_key SANKHYA_ORDER_WRITE_MODE off
    set_key SANKHYA_ORDER_WRITE_PROD_AUTH ""
    set_key ERP_ORDER_ENQUEUE_ENABLED false
    set_key ERP_ORDER_PRODUCTION_AUTHORIZED ""
    ;;
  *) echo "uso: production-order-write.sh on|off"; exit 2 ;;
esac

cd /opt/force-production/repo
bash deploy/scripts/sf-compose-production.sh up -d --no-deps api worker < /dev/null
echo "envio de pedidos: $ACTION"
