# Produção do Force — piloto (2 vendedores regionais, Vidya em paralelo)

Rodada do dono de 2026-12-01. Status das escolhas: ver `decisions.md` entrada **PROD-GL-1** (PROPOSED onde marcado). Operação do dia a dia: `deploy/README-production.md`.

Regra desta rodada: **o Force não escreve em nada do Sankhya de produção.** Envio de pedidos desligado; o worker de produção só lê (SELECT). Segredos nunca em chat nem em arquivo versionado.

## 1. Topologia (PROPOSED, exceto onde herda decisão aprovada)

| Item | Staging (intacto) | Produção (nova) |
|---|---|---|
| Projeto compose | `salesforce-staging` | `salesforce-production` |
| Pasta na VPS | `/opt/force-staging` | `/opt/force-production` |
| Segredos | `/opt/force-staging/config/secrets` | `/opt/force-production/config/secrets` (0700, arquivos 0600, dono `force-deploy`) |
| Banco | volume/serviço do projeto staging | volume/serviço do projeto production (`postgres` próprio, rede `backend` própria) |
| Portas (loopback) | 13000 api / 18080 web | 23000 api / 28080 web |
| Domínio | `force-teste.sistemasplac.com.br` | `force.sistemasplac.com.br` (PROD-GL-4, 2026-12-02; substitui `vendas`) |
| TLS | nginx do host + certbot | nginx do host + certbot (site próprio `deploy/production/nginx-vendas.conf`) |
| Sankhya | só Sandbox | só leitura do `placfestas.sankhyacloud.com.br`, sem credenciais até o dono instalar |
| Backups | `/var/backups/salesforce-staging` | `/var/backups/salesforce-production` |
| Downloads/APK | `/opt/force-staging/downloads` | `/opt/force-production/downloads` |

Isolamento (P-15, OPS-1/2/6): pastas, redes e volumes distintos; cada stack só enxerga o próprio diretório de segredos (montado por `SF_SECRETS_DIR` do próprio `compose.env`); papéis de banco distintos por banco; o worker de staging tem `SF_DEPLOY_ENVIRONMENT=staging` e o gateway **recusa** `SANKHYA_ENVIRONMENT=production` nele; o de produção tem `SF_DEPLOY_ENVIRONMENT=production` e **recusa** o Sandbox/homologação e qualquer host que não seja `placfestas.sankhyacloud.com.br` (`packages/sankhya/src/factory.ts`, teste em `factory.test.ts`).

## 2. Parâmetros de produção do piloto

| Parâmetro | Valor | Onde |
|---|---|---|
| `SF_DEPLOY_ENVIRONMENT` | `production` | compose (fixo) |
| `SF_ERP_ENVIRONMENT` | `production` | `compose.env` |
| `SF_DATASET_ID` | `plac-production-1` | `compose.env` |
| `SANKHYA_ORDER_WRITE_ENABLED` | `false` (fixo; o gateway ainda recusa a chave fora do staging) | compose |
| `SANKHYA_CUSTOMER_WRITE_ENABLED` | `false` (fixo) | compose |
| `SANKHYA_PROFILE_PHOTO_WRITE_ENABLED` | `false` (fixo) | compose |
| Envio de pedidos (`erp_submission`) | **desabilitado** (`erp_submission_disabled`; `ERP_ORDER_ENQUEUE_ENABLED` ausente) | api |
| `SANKHYA_ORDER_WRITE_REQUEST_BUDGET` | `300` por minuto (30% do limite de 1.000/min do Sankhya, que é da Plac inteira) | compose (worker) |
| `confirmAfterInclude` | LIGADO desde 2026-12-02 (PROD-GL-6, decisions §3.34): o Force confirma a nota logo após incluir e a liberação nasce na entrada | `installation.json` |
| Editar / Transformar | só orçamento (TOP 1000); pedido (TOP 1001): só Duplicar | regra do código (EDIT-1; `canConvertQuote` exige `isQuote`) e `erp.orderStatusDisplay` |
| Bairro/rua D-AT | o adaptador **recusa** criar bairro/rua fora do Sandbox; política de produção segue pendente | `packages/sankhya` |
| Varredura de pedidos parados | ativa no worker (`reviveAndEscalateStuck`); sem efeito enquanto o envio estiver desligado | worker |
| `SANKHYA_MODE` | `fake` + `ALLOW_FAKE_GATEWAY=1` e `SYNC_MIRROR_ENABLED` vazio **só** na subida vazia; para ler: `live` | `compose.env` |
| `SANKHYA_BASE_URL` / `ALLOWED_HOSTS` / `ENVIRONMENT` | `https://placfestas.sankhyacloud.com.br` / `placfestas.sankhyacloud.com.br` / `production` | `worker.env` |
| `API_AUTH_MODE` / `WEB_AUTH_MODE` | `local` na subida (admin/técnico); `external` quando o verificador de produção existir (ver §7) | `compose.env` |
| Código de servidor (SRV-1) | gerado uma vez, só o dono vê (`code-prod.txt`) | `server-code.sh production rotate` |
| Healthcheck | `/api/v1/health` (processo) e `/api/v1/ready` (banco) | api |

Observação: a configuração `confirmAfterInclude`, `orderStatusDisplay` e a varredura estão no código/`installation.json` do ambiente; o arquivo de produção é `/opt/force-production/config/installation.json` (modelo derivado do de staging, **sem** `confirmAfterInclude: true`).

## 3. Credenciais e conexão (item 3)

Arquivo: `/opt/force-production/config/secrets/worker.env` (modelo: `deploy/production/worker.env.example`). O dono edita no servidor, com o próprio usuário:

```
ssh plac-vps
sudo -u force-deploy nano /opt/force-production/config/secrets/worker.env
```

Preencher apenas as três linhas vazias `SANKHYA_CLIENT_ID=`, `SANKHYA_CLIENT_SECRET=`, `SANKHYA_X_TOKEN=`. Depois, em `/opt/force-production/config/compose.env`, trocar `SANKHYA_MODE=fake` por `SANKHYA_MODE=live`, apagar `ALLOW_FAKE_GATEWAY=1` e reiniciar o worker:

```
sudo -u force-deploy /opt/force-production/repo/deploy/scripts/sf-compose-production.sh up -d --no-deps --force-recreate worker
```

Verificação (não mostra segredo; só diz se a conexão de leitura funciona): ver `deploy/README-production.md`, "Verificar a conexão".

## 4. Código de servidor de produção (item 4)

Gerado uma única vez com `deploy/scripts/server-code.sh production rotate` (via `SF_PRODUCTION_COMPOSE=deploy/scripts/sf-compose-production.sh`), gravado no arquivo do dono fora do repositório; o terminal mostra só o caminho. O código de staging não muda.

**Perda de aparelho = rotacionar o código**: rodar de novo `rotate` (gera um novo, derruba todas as sessões, audita `config.server_code_rotated`), gravar no `code-prod.txt` e entregar o novo código só aos aparelhos que continuam em uso. O código antigo deixa de valer na hora.

## 5. Roteiro das estruturas no Sankhya de produção (item 6)

Para ser executado pelo Claude do chat do dono, com o login dele. **Só estrutura, nunca dado. O Force não escreve nada.** Fontes: `sankhya-spike.md` §9.56, §9.59, §9.60, `decisions.md` (CFG, D-V, SNK-5). Onde a fonte não prova, está marcado NEEDS VALIDATION.

Legenda: **Sandbox** = já existe/validado no Sandbox; **Produção** = estado conhecido em produção (levantamento do dono) ou o que falta.

### 5.1 Campo de origem do pedido — `TGFCAB.AD_FORCEORIGEM` (CRIADO em produção em 2026-12-02)
- Sandbox: existe (§9.56). Produção: **criado em 2026-12-02 pelo dono** (VARCHAR2 100, aceita nulo) e conferido por SELECT (relato do dono; o Force não consulta o dicionário de produção). Falta apenas a validação de gravação, que só ocorre com o envio ligado.
- Tela: Dicionário de Dados → tabela `TGFCAB` → aba Campos → novo campo.
- Valores: nome `AD_FORCEORIGEM`; descrição "Origem Force"; tipo "Texto padrão"; tamanho 100; permite nulo (sim); sem valor padrão; sem obrigatoriedade. Depois **reabrir** a tela de Lançamento de Notas (quem estiver com o Sankhya aberto precisa reabrir para ver o campo).
- Prova:
  `SELECT COLUMN_NAME, DATA_TYPE, DATA_LENGTH, NULLABLE FROM ALL_TAB_COLUMNS WHERE TABLE_NAME = 'TGFCAB' AND COLUMN_NAME = 'AD_FORCEORIGEM'`
  Esperado: 1 linha, `VARCHAR2`, `100`, `Y`. (A sintaxe do dicionário Oracle vem do tipo `VARCHAR2` já registrado; confirmar o banco se a consulta falhar: NEEDS VALIDATION.)
- Observação: nenhum pedido do Force é gravado com ele enquanto o envio estiver desligado.

### 5.2 Mobilidade nas TOPs — `TGFTOP.AD_MOBILIDADE`
- Produção (levantamento do dono 2026-11-23, §9.60): `'S'` somente em **1000** (orçamento), **1001** (pedido), **1051** e **2209**, todas `TIPMOV = 'P'` e ativas; as 47 TOPs `V` sem mobilidade. Sandbox: TOP 1001 igual (§9.56).
- Tela: Cadastro de Tipo de Operação (TOP) → campo adicional "Mobilidade" (`AD_MOBILIDADE`) → `S` nas TOPs que o Force usa; `N` ou vazio nas demais. **Se o Force usar mais alguma TOP, ela entra aqui**; o Force só lista TOP com `S`, `TIPMOV = 'P'` e a versão mais recente (`DHALTER` maior) (D-V, §9.59).
- Prova:
  `SELECT CODTIPOPER, DESCROPER, TIPMOV, ATIVO, AD_MOBILIDADE, DHALTER FROM TGFTOP WHERE AD_MOBILIDADE = 'S' ORDER BY CODTIPOPER, DHALTER DESC`
  Esperado: 1000, 1001, 1051, 2209 (e nenhuma outra sem decisão do dono), `TIPMOV = 'P'`.
- `AD_CODTIPOPERPAD`/`AD_PULARCONFIRMACAO` (TOP 1000 com `S`) fazem parte da configuração Vidya já existente em produção (decisions §3.x CFG-8); não criar nada novo.

### 5.3 Mobilidade nos produtos — `TGFPRO.AD_MOBILIDADE`
- Produção: preenchida (esperado reportado pelo dono: 1.694 produtos reduzidos a 1.502 visíveis; contagens do dono, não medidas pelo Force, NEEDS VALIDATION).
- Tela: Cadastro de Produtos → campo "Mobilidade" → `S` para os que o vendedor pode vender, `N` para os demais. Valor vazio esconde o produto.
- Prova:
  `SELECT AD_MOBILIDADE, COUNT(*) FROM TGFPRO WHERE ATIVO = 'S' GROUP BY AD_MOBILIDADE`
  Esperado: apenas `S` e `N` (e nenhum outro valor); `S` ≈ 1.502 (conferir com o dono).
  `SELECT USOPROD, COUNT(*) FROM TGFPRO WHERE ATIVO='S' AND AD_MOBILIDADE='S' GROUP BY USOPROD` — o Force só vende `USOPROD` em `V`, `R` (configuração `products.sellableUsageValues`).

### 5.4 Mobilidade nos tipos de negociação — `TGFTPV.AD_MOBILIDADE`
- Produção: 35 tipos com `S` (inclui devoluções 23 e 24, que o Force exclui por configuração `negotiationTypeExclusions`); diferem do Sandbox: 30, 45, 48, 105 e 145 só em produção (§9.56).
- Tela: Cadastro de Tipo de Negociação → "Mobilidade" = `S` nos que o vendedor pode usar.
- Prova:
  `SELECT CODTIPVENDA, DESCRTIPVENDA, ATIVO, AD_MOBILIDADE, DHALTER FROM TGFTPV WHERE AD_MOBILIDADE = 'S' ORDER BY CODTIPVENDA, DHALTER DESC`
  Esperado: os tipos de venda do piloto (decidir com o dono; devoluções 23/24 fora).

### 5.5 Mobilidade nas tabelas de preço — `TGFNTA.AD_MOBILIDADE`
- Produção: só **5** e **6** com `S` (0, 3, 9 e 13 com `N`); Sandbox: 0, 3, 5, 6, 9 com `S` (§9.56). `CODTAB` do cliente é obrigatório no cadastro (§9.60), opções = `TGFNTA` com `AD_MOBILIDADE='S'` e `ATIVO='S'`. Tabela padrão: 5. Confirmar com o dono se a **3** entra (§9.59 cita 5, 6 e 3).
- Tela: Cadastro de Tabelas de Preço → "Mobilidade".
- Prova:
  `SELECT CODTAB, NOMETAB, ATIVO, AD_MOBILIDADE FROM TGFNTA WHERE AD_MOBILIDADE = 'S'`
  `SELECT CODTAB, MAX(NUTAB), MAX(DTVIGOR) FROM TGFTAB GROUP BY CODTAB` — cada tabela do piloto tem versão vigente (o Force usa a versão pela vigência; preço ausente ≠ 0).
  `SELECT COUNT(*) FROM TGFPAR WHERE CLIENTE='S' AND ATIVO='S' AND CODTAB IS NULL` — clientes sem tabela usam a tabela de contingência 5.

### 5.6 Transportadoras
- Fonte (§9.56/CFG): o Force lê parceiros com `TRANSPORTADORA = 'S'` e `ATIVO = 'S'`; **nenhuma marcação de mobilidade é documentada para transportadoras** (NEEDS VALIDATION se o dono quer usar `AD_MOBILIDADE` aqui; o Force não lê esse campo em `TGFPAR` hoje, e clientes não têm mobilidade, D-AQ).
- Prova:
  `SELECT COUNT(*) FROM TGFPAR WHERE TRANSPORTADORA = 'S' AND ATIVO = 'S' AND CODPARC > 0`

### 5.7 Vendedores, usuários e vínculo
- Vínculo `TSIUSU.CODVEND → TGFVEN.CODVEND` (no máximo um vendedor por usuário) e `TGFVEN.ATIVO='S'` (Sandbox: validado, F-25/F-33).
- Prova (por usuário do piloto):
  `SELECT U.CODUSU, U.NOMEUSU, U.CODVEND, V.APELIDO, V.ATIVO FROM TSIUSU U JOIN TGFVEN V ON V.CODVEND = U.CODVEND WHERE U.CODUSU IN (<usuários do piloto>)`
  Esperado: 1 linha por usuário, `V.ATIVO='S'`.

### 5.8 Configuração Vidya (já existe; só conferir)
- `AD_TVDYCFGFRC` (linha `NUCFG = 1`), `AD_TVDYFRCSTS` (8 status com `PERMEDIT/PERMDUPLIC/PERMEXC`), `AD_TVDYGRUOP`/`AD_TVDYTOPGRU`: existem em produção porque o Vidya roda lá (CFG-8, decisions §3.x). O Force só **lê**.
- Prova: `SELECT NUCFG FROM AD_TVDYCFGFRC` (1 linha) e `SELECT COUNT(*) FROM AD_TVDYFRCSTS WHERE NUCFG = 1` (8).

### 5.9 Itens que NÃO precisam ser criados
- `AD_FORCECFG` e `AD_FORCELIMDESC`: existem vazias no Sandbox e **sem uso** (CFG-9). Não criar em produção.
- Qualquer outro `AD_FORCE*`: nenhum é exigido pelo código além de `AD_FORCEORIGEM`.

> **PROD-GL-5 (2026-12-02):** o dono decidiu ligar o envio (`decisions.md` §3.30). As validações abaixo seguem **não cumpridas antes do primeiro pedido**: 1, 3 e 4 só podem ser provadas pelo primeiro pedido do dono, pelo Force (nenhum pedido é criado em produção pelo desenvolvimento); a 2 (DESCMAX nulo) também só aparece com um pedido real. Falha de permissão aparece ao vendedor como "usuário de integração sem permissão" e no log. Desligar: `deploy/scripts/production-order-write.sh off`.

### 5.10 Antes de ligar o envio (validações que dependem de produção, NEEDS VALIDATION)
1. O gatilho `INX_TRG_TGFCAB_QTDVOL_ZERO` existe só em produção e **nunca foi exercitado** com pedido do Force (§9.56). Validar no primeiro pedido controlado.
2. `DESCMAX` nulo em 2.108 produtos ativos: comportamento do evento de desconto (evento 2) com nulo não foi validado.
3. Permissão do usuário de integração (OAuth) para gravar via `CACSP.incluirNota` em produção, e o limite de 1.000 requisições/min compartilhado com a Plac.
4. Política de bairro/rua (D-AT) em produção.

## 6. App e download (item 5)

- Variante `production` do app: nome "Sales Force", id `br.com.plac.force`, versão **1.0.0**, runtime `appVersion` (= 1.0.0), canal EAS `production`, `versionCode` 1. O endereço do servidor **não** é fixo no APK: vem do código de servidor digitado na primeira abertura (SRV-1); o APK recusa ser montado com `EXPO_PUBLIC_API_URL`.
- OTA: `node apps/mobile/scripts/publish-ota-production.mjs "<mensagem>"` (canal/branch `production`, falha se o bundle trouxer o endereço do staging).
- Atualização do APK dentro do app: `latest-production.json` em `/opt/force-production/downloads` (mesma central de downloads, `docs/downloads-center.md`); página `/downloads` do site de produção.

## 7. Checklist do piloto (item 7)

**Cada vendedor regional**
1. Usuário Sankhya ativo (`TSIUSU`) com vendedor vinculado (`TSIUSU.CODVEND` → `TGFVEN` ativo; §5.7).
2. Grupo de vendas do Sankhya conforme a regra do dono (grupo e papel no Force; o mapeamento exato de grupo → papel é decisão do dono, NEEDS VALIDATION).
3. Carteira de clientes atribuída pela **troca de vendedor** (gerente, lote, com desfazer; filtro "Sem vendedor"); sem isso o vendedor não vê clientes.
4. Conta no Force vinculada ao usuário Sankhya (login externo, AUTH-5/PB-1) — exige o verificador de produção com credencial **somente de autenticação** (fora desta rodada).
5. APK 1.0.0 instalado no celular e o **código de servidor** de produção digitado (entregue pelo dono).

**Gerente**
1. Grupo **VENDAS GERENCIAL** no Sankhya, usuário ativo e vendedor vinculado.
2. Papel `manager` no Force; é ele quem faz a troca de vendedor e atribui a carteira.

**Antes de ligar o envio de pedidos (uma linha para o dono)**
> "Estruturas do item 6 prontas e conferidas pelos SELECTs; ligue o envio de pedidos em produção."

Ao receber essa linha, o passo seguinte (fora desta rodada) é: validar os gates de §5.10, abrir `SANKHYA_ORDER_WRITE_ENABLED`/`ERP_ORDER_ENQUEUE_ENABLED` para produção por nova decisão (hoje o gateway recusa a chave fora do staging), `SANKHYA_ORDER_ORIGIN_FIELD=AD_FORCEORIGEM`, um pedido controlado e a conferência da nota pela equipe da Plac.

## 7. Estado da rodada de 2026-12-02 (PROD-GL-2)

- No ar: release da produção, HTTPS (certbot) em `force.sistemasplac.com.br`, APK 1.0.0 em `/downloads`, backups `sf-production-*` com restauração testada, verificador de produção (`VERIFIER_MODE=live`, host exato `placfestas.sankhyacloud.com.br`), `API_AUTH_MODE=external`, `EXTERNAL_AUTO_PROVISION=0`, admin local `admin.force`.
- **Aberto, bloqueia a leitura do Sankhya (espelho):** o worker em `SANKHYA_MODE=live` recebe `HTTP 404` na autenticação (`/authenticate`) quando `SANKHYA_BASE_URL` é o host do cliente (`placfestas.sankhyacloud.com.br`). A autenticação OAuth e o gateway vivem no host da API Sankhya (no Sandbox, `api.sandbox.sankhya.com.br`; em produção, `api.sankhya.com.br`, ver `sankhya-spike.md` §9.1), enquanto o login humano do verificador usa o host do cliente. O gateway só aceita o host do cliente em produção (SNK-3). Trocar a lista de hosts de produção exige decisão do dono (nova entrada em `decisions.md`); não foi alterada. Enquanto isso o espelho de produção contém só linhas do gateway sintético da rodada anterior (clientes 230, vendedores 12 etc.), que **não são dados reais**.
- Contas do piloto: `account create-external` pede a senha Sankhya do próprio usuário (terminal, sem eco); só o dono pode executar.

## 8. Estado da rodada de 2026-12-02 (PROD-GL-3)

- **Resolvido o bloqueio da leitura:** o worker autentica (OAuth) e lê pelo host da API Sankhya de produção (`SANKHYA_BASE_URL=https://api.sankhya.com.br`, `SANKHYA_ALLOWED_HOSTS` com a API e o host do cliente); decisão `decisions.md` §3.28. Release `acf95259`.
- Espelho sintético removido de produção (11 tabelas `erp_*` e as linhas antigas de `sync_state`) e o espelho real gravado na primeira rodada: clientes 5.582, produtos 1.859 (222 sem preço na tabela 5), grupos 362, transportadoras 754, tabelas de preço 5 (0, 3, 5, 6, 9), versões 11, preços de lista 7.898, alíquotas de IPI 9.
- Não espelhados (jobs desligados nesta rodada): vendedores e usuários do diretório (`AUTH_DIRECTORY_SYNC_ENABLED=0`) e a configuração lida do Sankhya (`CONFIG_SYNC_FROM_SANKHYA=0`; as TOPs 1000/1001 vêm do arquivo de bootstrap).
- Contas: `admin.force` (local) intacto; gerente `SUP` criada **pendente** (`create-external --pending`: sem senha, sem vendedor); o vínculo se completa no primeiro login pelo verificador, dentro de 14 dias.
- Envio de pedidos e cadastro de cliente continuam desligados.

## 9. Estado da rodada de 2026-12-02 (leitura de configuração e diretório ligadas)

- `CONFIG_SYNC_FROM_SANKHYA=1` e `AUTH_DIRECTORY_SYNC_ENABLED=1` em `/opt/force-production/config/compose.env` (backup `compose.env.bak-gl3b`); só o worker foi recriado. Nova versão de configuração `sankhya-overlay:plac-production-2026-12-01` (`source_kind=sankhya`, vigente); a de arquivo ficou como histórico. Leitura sem aviso: 7 TOPs com mobilidade (209 ocultas), 24 negociações visíveis (132 ocultas; 20 gravadas em `sales.negotiationTypes`).
- TOPs elegíveis: 1000, 1001, 1009, 1051, 1061, 2209, 2309. O Force só consome hoje `hasIpi`, `addsIpiToTotal` (IPI zerado) e orçamento; `priceBase`, `bonus`, `sharedDifal` e `alwaysRequiresRelease` são espelhados, mas nenhuma regra os usa. Lacuna: TOP 1061 (amostra grátis) tem base de preço `R` e bonificação, e o Force estima com a tabela de preço.
- Diretório: 85 vendedores (57 ativos) e 83 usuários (57 com vendedor, 26 sem; códigos 1 a 85). O espelho não traz o login. Clientes 5.582 e produtos 1.859 (V 1.339, R 520). IPI: código 0 (`<sem IPI>`, 526 produtos vendáveis) e 8 (`SUSPENSÃO IPI`, nenhum produto) vêm sem alíquota e valem "isento" (`rate_missing`), nunca 0% real.
- Testes de integração (Testcontainers) dos itens PROD-GL-3: NÃO executados (sem Docker local; VPS compartilhada não usada; CI sem execução: runs 158 a 164 cancelados sem job, 165 pendente). Testes unitários: sankhya 625 e server/unit (66 arquivos) verdes.

## Endereços oficiais (PROD-GL-4, 2026-12-02)

Produção `force.sistemasplac.com.br` (nginx → 23000/28080, certificado existente); staging `force-teste.sistemasplac.com.br` (→ 13000/18080, certificado novo); `vendas` removido (site e certificado). Decisão: `docs/decisions.md` §3.29. Pré-requisito de DNS do dono: registros A de `force` e `force-teste` → 72.62.11.35.
