# Runbook da produção (piloto) — Sales Force

Plano e parâmetros: `docs/implementation/production-go-live.md`. VPS: `<vps-alias>`; usuário de deploy `force-deploy`; stack `salesforce-production` em `/opt/force-production` (o staging, `/opt/force-staging`, não é tocado). Tudo abaixo roda **na VPS**, como `force-deploy`.

Regra: nenhuma escrita no Sankhya de produção; o worker só lê. Nenhum segredo neste repositório.

## Layout
```
/opt/force-production/
  repo/                 clone (deploy/, scripts)
  config/compose.env    valores não secretos (modelo: deploy/production/compose.env.example)
  config/installation.json   configuração do ambiente (erp.confirmAfterInclude: true, PROD-GL-6)
  config/secrets/       0700; api.env migrate.env worker.env verifier.env edge.env backup.env postgres.env db-admin.env restore-test.env (0600)
  data/ logs/ backups/ downloads/
/var/backups/salesforce-production   dumps lógicos
```
Cada arquivo de segredo tem modelo `deploy/production/<nome>.env.example`. Senhas de banco: gerar no servidor (`openssl rand -base64 33`), nunca no chat.

## Subir / atualizar (release)
Do computador do dono, com o commit já enviado ao `origin`:
```
ssh <vps-alias> 'sudo -n -u force-deploy bash -s -- <SHA-COMPLETO>' < deploy/scripts/production-release.sh
```
Isso faz build das imagens do SHA, roda a migração (`force_migrator`, one-shot), aplica papéis/grants (`SF_RUN_DB_ROLES=1`, `deploy/staging/db-roles.sql`), sobe api/worker/web e testa `/api/v1/ready`.

## Healthcheck
```
curl -s http://127.0.0.1:23000/api/v1/health   # processo
curl -s http://127.0.0.1:23000/api/v1/ready    # banco
deploy/scripts/sf-compose-production.sh ps
```

## Rollback
```
deploy/scripts/rollback-production.sh   # ou: rollback-production.sh <sha>
```
Volta às imagens da release anterior (mantidas). Migrações são expand→migrate→contract (P-16): voltar a imagem não desfaz esquema aditivo.

## Backup, restauração e logs
- Agora: `deploy/scripts/sf-compose-production.sh --profile ops run --rm backup` e `... restore-check` (restaura o dump num banco descartável e confere).
- Automático: cron `/etc/cron.d/force-production-backup` (linhas no cabeçalho de `deploy/production/backup-cron.sh`; backup a cada 4 h, teste de restauração diário).
- Rotação de logs: copiar `deploy/production/logrotate-force-production` para `/etc/logrotate.d/force-production`. Logs dos containers limitados pelo driver json-file do compose.
- Cópia fora do servidor (offsite): pendente de provedor (V-04); até lá o backup está só na VPS — declarado.

## TLS e domínio
1. DNS: registro A `force.example.com` → 203.0.113.10 (dono).
2. O site do nginx do host da produção é `/etc/nginx/sites-available/force`. Ele está em uso e tem o bloco 443 (certificado), que o repositório não guarda.
3. `deploy/production/nginx-force.conf` é só um **modelo**, sem o bloco 443. **Nunca** substituir o arquivo do servidor por ele nem rodar `certbot install`. Mudanças (log mascarado, `error_log`, novos `location`) são aplicadas à mão, só as linhas que mudaram, com cópia de segurança antes; depois `sudo nginx -t && sudo systemctl reload nginx`.

## E-mail (somente o dono)
Variáveis do worker, em `config/secrets/worker.env`. `MAIL_SMTP_HOST` vazio = nenhum e-mail. Com SMTP configurado, só sai o "Enviar para o cliente" (quando o vendedor aperta o botão).

Os e-mails automáticos (pedido recebido, confirmado, faturado) têm chave própria, **desligada por padrão**: `MAIL_ORDER_STATUS_ENABLED=true` liga. Depois de mudar o arquivo, recriar o worker. Ao ligar, só saem os e-mails de eventos posteriores; os anteriores são descartados.

## Aulas em vídeo (aba Aprender)
Arquivos em `/opt/force-production/learn-media` (no staging, `/opt/force-staging/learn-media`): fora do repositório e da imagem, permanecem entre deploys. Cada arquivo tem o nome do próprio conteúdo (`<sha256>.mp4|jpg|srt`) e há um `manifest.json` dizendo de qual aula é cada um.

Depois de copiar os arquivos, ligue-os às aulas já cadastradas (não cria nem renomeia nada; pode repetir): `sf-compose-production.sh exec -T api node dist/learn-videos.js`. Vídeo trocado = arquivo novo no manifesto; o app baixa de novo sozinho.

## Credenciais do Sankhya de produção (somente o dono)
Só leitura. Editar no servidor, sem colar em chat:
```
sudo -u force-deploy nano /opt/force-production/config/secrets/worker.env
```
Preencher `SANKHYA_CLIENT_ID=`, `SANKHYA_CLIENT_SECRET=`, `SANKHYA_X_TOKEN=`. Em `config/compose.env`: `SANKHYA_MODE=live`, remover `ALLOW_FAKE_GATEWAY=1`, definir `SYNC_MIRROR_ENABLED=true`. Reiniciar:
```
deploy/scripts/sf-compose-production.sh up -d --no-deps --force-recreate worker
```
**Verificar a conexão (não mostra segredo):**
```
deploy/scripts/sf-compose-production.sh logs --tail 40 worker | grep -i "gateway\|sankhya"
```
Esperado: gateway `live`, `environmentKind: production`, host `erp.example.com`, e o espelho lendo. Qualquer erro de configuração cita só o **nome** da variável.

## Código de servidor (SRV-1)
```
SF_PRODUCTION_COMPOSE=/opt/force-production/repo/deploy/scripts/sf-compose-production.sh deploy/scripts/server-code.sh production rotate
```
O código aparece uma vez: gravar no arquivo do dono (`code-prod.txt`, fora do repositório). **Perda/roubo de aparelho: rodar `rotate` de novo** — o código antigo e todas as sessões caem; entregar o novo só aos aparelhos em uso.

## Isolamento de segredos
Staging e produção têm diretórios de segredos, redes e volumes próprios, `SF_SECRETS_DIR` próprio e papéis de banco próprios. O gateway recusa produção em instalação não-produção e Sandbox em produção.
