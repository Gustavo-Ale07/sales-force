#!/bin/bash
# Backup automatico + teste de restauracao da PRODUCAO. Roda como force-deploy (cron abaixo). Um backup so conta depois de restaurado (OPS-x).
#   /etc/cron.d/force-production-backup:
#   15 */4 * * * force-deploy /opt/force-production/repo/deploy/production/backup-cron.sh backup >> /opt/force-production/logs/backup.log 2>&1
#   45 3  * * * force-deploy /opt/force-production/repo/deploy/production/backup-cron.sh restore-check >> /opt/force-production/logs/backup.log 2>&1
# (a cada 4 h: RPO de producao do piloto; o RPO alvo <= 15 min exige arquivamento de WAL/PITR do provedor gerenciado, pendente V-04.)
set -u
export SF_TARGET_ENV=production
cd /opt/force-production/repo || exit 1
C=deploy/scripts/sf-compose-production.sh
echo "$(date -u +%FT%TZ) $1 inicio"
case "${1:-}" in
  backup) bash "$C" --profile ops run --rm backup ;;
  restore-check) bash "$C" --profile ops run --rm restore-check ;;
  *) echo "uso: backup-cron.sh backup|restore-check"; exit 2 ;;
esac
rc=$?
echo "$(date -u +%FT%TZ) $1 fim rc=$rc"
exit $rc
