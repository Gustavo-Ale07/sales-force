# Security Model — Sales Force

**Responsibility of this file:** how identities, sessions, devices, authorization, sensitive data, secrets and third parties are protected, and which risks are accepted.

**Not in this file:** coding-level rules → `.claude/rules/security.md`; protocol mechanics → `sync-protocol.md`; rationale → `decisions.md`.

**Last updated:** 2026-09-16

### Status markers used below

- **No marker:** the statement has the status of the decision or requirement it cites. As of 2026-09-18:
  - **APPROVED:** P-01…P-22 (including P-18 customer approval, P-19 single account table, P-20 representatives never receive cost, margin or general export capability, P-21 server-side authorization applied to sync, AI and dashboards, P-22 secrets), SNK-3 (including the read-only production inspection exception), SNK-4, MOB-3, OPS-6, OPS-1 (including database network access), DATA-1, STACK-7, OPS-2, STACK-2 (worker-only Sankhya credentials), STACK-3, STACK-6 (outbox as business record), DATA-2 (migration policy), ARCH-1.
  - **APPROVED 2026-09-18:** STACK-5 (same-origin SPA); approved in direction: MOB-1 (Expo development builds; the architecture stays compatible with encrypted local storage, EAS Update and update code signing) and MOB-2 (encrypted local database; library NEEDS VALIDATION, V-09); SEC-1 (spike credentials are exposed: rotated before runtime use, never committed or wired into the runnable application), SNK-6 (no production authentication or data probe without explicit owner authorization).
  - **PROPOSED (not binding):** AUTH-1…AUTH-4 (Round 4), SYNC-1…SYNC-3 (Round 5), SNK-1, OPS-3…OPS-5 (Round 7), P-23 (cost/margin never on mobile for any user, never to AI).
  - Requirements cited as `spec §x` / `RF-*` are draft until Specification v1.0.
- **[PROPOSED]**: additional baseline control recommended here, to be confirmed in the security decision round. Not binding.
- **[UNDECIDED …]**: open question listed in `decisions.md` §5.

This model is therefore largely a **proposal**: most sections describe the control set recommended for Round 4, built on the APPROVED principles above.

---

## 1. What we protect and from whom

### 1.1 Assets

| Asset | Why it matters |
|---|---|
| Customer portfolio (accounts, contacts, purchase history) | Core commercial asset; exfiltration to competitors |
| Financial titles, credit limits | Confidential customer financial data |
| Prices, discount limits, approval rules | Commercial strategy |
| Cost and margin | Most sensitive commercial data (P-20 APPROVED; P-23 PROPOSED) |
| Personal data of contacts and users | LGPD obligations |
| Sankhya credentials | Full ERP access |
| Sessions, refresh tokens, device keys | Account takeover |

### 1.2 Threats considered

| Threat | Primary controls |
|---|---|
| External representative copying the portfolio to a competitor | Mobile-only (AUTH-3), server code (SRV-1; device approval AUTH-2 superseded), no general export capability (P-20), scope (AUTH-4), audit |
| Lost or stolen phone | Encrypted local database (MOB-2), revocation + wipe, max offline period |
| Password reuse / credential stuffing | Strong password policy, breached-password check, lockout, rate limiting, server code (SRV-1) |
| User seeing another portfolio | Central policy (AUTH-4), scope-aware sync (SYNC-3), matrix tests |
| Sensitive field leak through API or sync | Explicit response mapping, field rules in §6 |
| Staging touching production | Environment separation (P-15, SNK-3) |
| Compromised dependency or CI | Dependency review, pinned actions, protected production environment (OPS-3) |
| Personal data sent to third parties | Scrubbing (OPS-4), minimization (P-14), processor register (§11) |

---

## 2. Profiles

**Internal `operations` profile (owner ruling 2026-11-23, option A; record in decisions.md):** internal Pedidos/Financeiro staff. Web only, external-only login through the Sankhya directory (no local password, never a seller link), granted solely the release queue for its configured sectors (`erp.releaseQueue.sectorUsers`), the session refresh and logout; deny by default everywhere else. A seller never sees the release queue. Details: `docs/implementation/release-queue.md`.

Defined in `project-spec.md` §2: Admin, Diretoria, Gerente, Vendedor interno, Representante externo (PJ), Cadastro/Financeiro. Default permissions follow the matrix in `project-spec.md` §8.2, applied through the model in §5.

---

## 3. Authentication (P-11, AUTH-1)

### 3.0 Authentication modes (implementation note, owner-approved for staging while the Sankhya adapter is blocked)

- `AUTH_MODE=dev`: development only (needs `ALLOW_DEV_AUTH=1`; refused when `NODE_ENV=production`).
- `AUTH_MODE=local`: valid in production. Local Argon2id login for the `admin` and `technical` profiles only (AUTH-5, ROLE-1; `technical` is not equivalent to `admin`). Never local login for operational sellers, in any mode (AUTH-6, APPROVED 2026-10-28: a seller account never verifies a local hash; audit reason `seller_local_password`). When the verifier/Sankhya is unavailable a NEW login is refused (503 `service_unavailable`, fail closed, no local fallback) while an EXISTING session keeps working until it expires or is revoked; a stale directory mirror or failing sync never revokes a `sankhya_auto` link nor drops a session (revocation only on a fresh, successful directory read). Seller/manager accounts fail with the same uniform `invalid_credentials` after the same work and count toward the same lockout and throttles (audit reason `mode_role_not_permitted`); their existing sessions stop resolving. No external login route, no `ALLOW_DEV_AUTH` (setting it is a boot error), no demo bypass. Unknown modes fail boot. Operational login goes through a dedicated internal verifier (STACK-2a, option C, APPROVED 2026-10-02): Web/Mobile → API → verifier → Sankhya; internal network only, password only in memory, timeout, throttle, fail closed, minimal response, no Sankhya token to the API/client. Only structure/configuration exists now; the real adapter is `BLOCKED_EXTERNAL_SECRET`, it needs its own mode, and `AUTH_READY_FOR_STAGING_OPERATIONAL = NO` until it is wired.
- `AUTH_MODE=external` (PB-1, APPROVED 2026-10-28; refines AUTH-5/AUTH-6): the non-dev, production-target mode. Operational users (`seller`, `manager`) authenticate only through the internal Sankhya verifier (STACK-2a/2b); `admin` and `technical` only with local Argon2id; a local password never opens an operational session (audit reasons `seller_local_password`, `mode_role_not_permitted`); no demo bypass. Boot is refused (variable names only, never values) when: `EXTERNAL_LOGIN_ENABLED` is not `1`; `VERIFIER_URL` or the shared secret (`VERIFIER_SHARED_SECRET` xor `_FILE`, >= 32 characters) is missing or unusable; `EXTERNAL_AUTO_PROVISION=1` without `EXTERNAL_IDUSU_IS_CODUSU_VALIDATED=1`; `ALLOW_DEV_AUTH` or `SF_ALLOW_DEMO_ACCOUNTS` is set; plus every production guard of the other modes. Defense in depth: `assertSafeAuthConfig` (config build and IAM module wiring) throws if an `external` config lacks the directory login or admits `manager` as a local-password role. The operator CLI (`account create --role seller|manager`) and the development seed refuse to run under `AUTH_MODE=external` (no dormant local-password operational accounts; use `account create-external`). `dev` and `local` are unchanged; `local` plus `EXTERNAL_LOGIN_ENABLED=1` (the temporary hybrid) still boots but is not the target. Session responses report `authMode: external`. A `seller` session whose account is not linked to a directory user stops resolving in every mode (AUTH-6 ruling A). `AccountService.createAccount` also refuses `seller`/`manager` under `external`; `assertSafeAuthConfig` runs in `authConfigFromEnv`, the `AuthService` constructor and `IamModule.register`.

### 3.1 Credentials

- Email + password. No 2FA (accepted risk, §12).
- Passwords hashed with Argon2id. Plaintext passwords are never stored or logged.
- Minimum 12 characters (RF-IAM-1).
- New passwords are rejected if found in breached-password data (HIBP k-anonymity range API — only a hash prefix leaves the server) or in a local list of common passwords.
  - **[UNDECIDED — Phase 0 security review]** behavior when the breach API is unavailable.
- Progressive lockout: 5 failures → 15 minutes locked; repeated lockouts → admin unlock (RF-IAM-2).
  - **[UNDECIDED — Phase 0 security review]** number of lockouts that requires admin unlock.
  - Note (accepted by design, Phase 0 review round 2026-10): in external (directory) login, a valid directory credential whose account/seller link fails reconciliation (`external_link_mismatch`) is refused with the same uniform `invalid_credentials` and counts toward the per-login and per-IP lockout like a wrong password. The distinct reason is only in the audit row. Consequence: a misconfigured link can lock that login; an admin fixes the link and unlocks.
  - Failure-path audit writes are best effort (AUDIT-1): if the audit store fails during a refused login, the client still gets the uniform `invalid_credentials` (counters already moved, minimum-duration padding kept) and only the error class is logged; throttle and lockout never depend on audit persistence.
  - **Exception — successful privileged login (AUDIT-1, APPROVED 2026-10-02):** for a successful local admin/technical login the audit record is mandatory and fail closed: if it cannot be recorded, no privileged session is created. Implementation note: the code applies this stricter rule to every successful login (any mode or role), via one transaction for session and audit row; the decision text is the minimum.
- Password reset by email: single-use link valid for 30 minutes (RF-IAM-3).
- **[PROPOSED]** Login and reset responses do not reveal whether an email is registered.

### 3.2 Sessions

- Session and access/refresh tokens are opaque random values; the server stores only their hashes.
- **Web:** session identifier in an `httpOnly`, `Secure`, `SameSite=Lax` cookie; CSRF protection; expires after 12 hours of inactivity (spec §12.1).
- **Mobile:** short-lived access token (initial value 15 minutes, configurable) and a rotating refresh token (30 days, spec §12.1) kept in the device secure store. Reuse of an already-rotated refresh token invalidates it (spec §12.1); **[PROPOSED]** reuse also revokes the whole session family.
- **Every request** checks:
  - session active and not expired;
  - user active and not locked;
  - session version current;
  - valid server code (`X-Server-Code`, SRV-1, §4.1) before anything else, except the health/ready probes and `GET /server-code/check`;
  - channel allowed for the user's profile (§4.2).
- The session version increments on password change or reset, user deactivation and administrative session revocation, which invalidates existing sessions immediately.
- Permission changes take effect on the next request because authorization is evaluated per request from current data.

---

## 4. Devices and channels

### 4.1 Código de servidor (SRV-1, APPROVED 2026-11-27; substitui a aprovação de aparelho AUTH-2)

A aprovação de aparelho foi removida por completo em todos os ambientes (tabelas `device`/`push_device` sem uso, expand-only). O controle passa a ser o código de servidor, um por ambiente.

- **Formato:** 256 bits aleatórios (`k`); o código é `sf1.` + base64url(`{a: URL da API, k: segredo}`). O mesmo APK serve staging e produção conforme o código digitado.
- **Cliente:** primeira abertura (app ou site em navegador novo) só mostra "Adicionar servidor". App: armazenamento seguro; site: `localStorage`. Todo request leva `X-Server-Code: k`, inclusive login e renovação de sessão.
- **Servidor:** guarda só o SHA-256 de `k`; comparação em tempo constante; 401 sem corpo; 20 falhas em 10 min por IP => 429; sem código ativo => falha fechada. Exceções: sondas `getHealth`/`getReady` e `GET /server-code/check`.
- **Ameaças que cobre:** API aberta a qualquer cliente que descubra a URL; varredura e credential stuffing contra o login (exige o código antes de qualquer tentativa); APK ou site de um ambiente falando com outro.
- **O que NÃO protege:** o código é portador (quem o tem fala com a API; ainda precisa de usuário e senha); não identifica pessoa nem aparelho; não substitui 2FA (P-11, risco aceito); não limita cópia de dados por quem já tem conta e escopo (escopo, P-20 e auditoria seguem valendo). `EventSource` e imagens do site usam fetch/blob ou fallback por polling, porque não enviam cabeçalho.
- **Geração e visualização:** o código NUNCA passa por tela (nem administrador gera ou vê). Só por SSH: `deploy/scripts/server-code.sh <staging|production> show-hash` (prefixo do hash e data) e `rotate`.
- **Rotação:** `rotate` gera novo código, derruba todas as sessões e imprime o código uma única vez; clientes com o código antigo recebem 401 e precisam adicionar o novo servidor. Rotacionar também é a resposta a vazamento.
- **Auditoria:** `config.server_code_rotated` (actor `cli`); falhas e 429 em log sem o valor enviado. O código nunca vai para git, docs, logs ou chat além da entrega ao dono.
- **Vazamento:** rotacionar imediatamente (efeito em todos os clientes), revisar auditoria de login do período e, se houver suspeita de uso, sessões e contas afetadas (bloqueio, troca de senha). Produção só recebe código quando o dono pedir.
- **Revogação e offline:** sessões revogadas invalidam o acesso de imediato; no próximo contato o app apaga o banco local e os arquivos em cache. Período máximo offline: 7 dias (configurável); depois o app bloqueia o uso até sincronizar.
- **App antigo (0.2.0):** recebe 401 e precisa do APK 0.3.0. O bypass `SF_ALLOW_LEGACY_APP_LOGIN` foi removido.
- **[UNDECIDED R16]** manipulação do relógio contra o bloqueio offline.
- Histórico: a regra anterior (registro `pending` → `approved` → `revoked`, aprovação por admin/gerente, 1 aparelho ativo) era PROPOSED (AUTH-2) e está SUBSTITUÍDA.

### 4.2 Channel restriction (AUTH-3)

- The external representative profile cannot authenticate on the web application.
- Enforced server-side at login and on every request, not by hiding the web UI.
- **[UNDECIDED — Phase 1, R14]** UX for representative spreadsheet imports (in-app or on-behalf by an internal user).

---

## 5. Authorization (AUTH-4)

### 5.1 Model

- **RBAC:** named permissions `resource.action` (e.g. `order.approve`, `account.export`) grouped into profiles; the admin adjusts profile permissions (RF-IAM-6).
- **Data scope per permission:** `nenhum`, `proprio`, `equipe`, `tudo`.

| Scope | Records visible |
|---|---|
| `nenhum` | none |
| `proprio` | accounts where the user is owner or attendant; records where the user is the responsible person |
| `equipe` | `proprio` of the user and of every member of the teams they manage, including sub-teams |
| `tudo` | all records of the resource |

- **Accounts:** one owner (the Sankhya seller for Sankhya customers) plus zero or more attendants assigned in Sales Force. Attendants never become owners in Sankhya.
- **Child records:** visible when the account is in scope, or when the user is the record's responsible person. Account-derived data (financial titles, orders, contacts, history) inherit account visibility.
- **[PROPOSED]** New permissions default to denied.

### 5.2 Enforcement

- One central policy module in the server computes access decisions and scope filters.
- Every path that returns or changes user-facing data uses it: API endpoints, sync pull and push, exports, dashboards, jobs acting on behalf of a user, AI tools (Phase 3).
- There is no unscoped query path for user-facing data.
- **[PROPOSED]** System jobs run with an explicit system context and are audited.
- Hidden UI, disabled buttons, client route guards and local mobile filters are never authorization.
- PostgreSQL row-level security is not used initially; adding it later requires a decision.
- Every endpoint touching scoped data has authorization matrix tests (profile × scope × ownership).
- **[UNDECIDED R17]** deduplication lookup must not reveal other portfolios.

---

## 6. Sensitive data exposure (P-20 APPROVED; P-23 PROPOSED)

| Data | Rule |
|---|---|
| Cost and margin | Never sent to representatives on any channel (P-20, APPROVED). Never sent to the mobile app for any user and never sent to AI providers (P-23, PROPOSED). On the web, only for profiles with explicit permission (Admin, Diretoria; Gerente configurable — spec §8.2). |
| Exports (CSV/XLSX, bulk downloads) | Representatives never receive general export capability (P-20, APPROVED). Proposed enforcement: no export permission is grantable to the profile and no bulk-download endpoint serves it. Every export is audited. |
| Representative sharing | Limited to the PDF of a quotation or proposal for their own customer (spec §12.2). |
| Cross-portfolio data | Never delivered outside scope, including in sync bundles, error messages and deduplication responses. |

- Field filtering happens in server response mapping from explicit DTOs. Clients never receive a field so that the UI can hide it.
- One figure of the management panel leaves it (GOL-GESTAO, `decisions.md` §3.58): `GET /goals` sums the month sales of the caller's scope (a representative: their own sellers only; manager and admin: the team total and one row per active seller, whatever the panel login list says), with its three lines. The rows are narrowed by the central scope before anything is summed or returned; every panel route stays manager-only.
- Database rows are never serialized directly to responses.

---

## 7. Synchronization security

- Sync endpoints use the same policy module as the API (§5.2).
- Scope changes produce removals and additions through scope events (SYNC-3); records leaving scope are deleted from the device.
- Devices that are `pending` or `revoked` receive no business data.
- Offline decisions (price, discount, credit, state) are revalidated by the server (P-08).
- Details: `sync-protocol.md`.

---

## 8. Mobile data protection

- Local database encrypted (MOB-2); the key is kept in the device secure store.
- Tokens only in the secure store.
- EAS updates are code-signed (MOB-1, approved in direction: the architecture stays compatible with update code signing).
- Local schema contains no cost or margin fields.
- **[UNDECIDED R19]** exclusion of app data from OS backups; temporary handling of generated PDFs.
- **[UNDECIDED R45]** behavior when the local encryption key is lost.

---

## 9. Web application protection

- Same-origin single-page app; session cookie only; no tokens in browser storage (STACK-5, AUTH-1).
- HTTPS everywhere with HSTS (spec §12.3).
- **[PROPOSED]** Content Security Policy restricting scripts to the application's own origin.

---

## 10. Server, infrastructure and delivery

- All input validated with Zod contracts; database access parameterized through Drizzle (spec §12.3).
- Rate limiting per IP and per user on login, password reset, sync, webhooks and AI endpoints (spec §12.3).
- Inbound webhooks authenticated by token or signature (spec §12.3; later phases).
- **Secrets:**
  - provided per environment through environment configuration outside the repository;
  - never in client bundles, logs, fixtures or error reports;
  - Sankhya credentials exist only in the worker runtime and, for authentication only, the dedicated internal verifier (STACK-2, amended by STACK-2a); never in the API, web or mobile;
  - backed up in an encrypted store outside the servers ([PROPOSED], with OPS-3 in Round 7).
- **Database network access (OPS-1, batch 3):** private networking between production compute and PostgreSQL is preferred; an IP-allow-listed TLS endpoint is only a fallback when the provider offers no appropriate private networking, with firewall limited to fixed application IPs, mandatory TLS certificate verification, strong unique rotated credentials, all other sources rejected, and security-review approval. PostgreSQL openly exposed to the internet (e.g. `0.0.0.0/0` + password) is REJECTED. Production and staging credentials are separate (OPS-1, P-15).
- **Schema changes (DATA-2):** migrations run only through the controlled, concurrency-protected migration step; direct schema synchronization (`drizzle-kit push` or equivalent) never touches staging with valuable data, pilot or production.
- **[PROPOSED]** The migration job uses a database role with DDL rights; the application role has none.
- **[PROPOSED]** The application role cannot update or delete audit log rows.
- **CI/CD (OPS-3):**
  - actions pinned to commit SHA;
  - production deploys require manual approval through a protected GitHub Environment;
  - the deploy user on hosts has only the rights needed to pull images, run the migration job and restart services;
  - dependency update automation and vulnerability scanning in CI.
- **Environment separation (P-15, SNK-3):**
  - no production data or credentials in development, CI or staging — the only exception is an owner-authorized read-only Sankhya production diagnostic inspection during a spike (SNK-3, §10.1), which is never an environment;
  - staging never connects to Sankhya production;
  - test fixtures are synthetic or sanitized.

### 10.1 Read-only Sankhya production diagnostic inspection — APPROVED (SNK-3, batch 2)

An exceptional diagnostic mechanism during a technical spike, **not** an environment strategy. Allowed only when all conditions hold:

| # | Control |
|---|---|
| 1 | The project owner explicitly authorizes that specific occasion (recorded before the inspection) |
| 2 | No adequate homologation/test environment exists for the question being investigated |
| 3 | No write operation is performed |
| 4 | Credentials are read-only where technically possible (support NEEDS VALIDATION, S0.7) |
| 5 | Only the minimum required information is inspected |
| 6 | Real customer/business data is not copied unnecessarily; raw captures stay in git-ignored `.sankhya-raw/` |
| 7 | Anything persisted in the repository is sanitized first (`sankhya-spike.md` §6) |
| 8 | Credentials and tokens are never written to Git |
| 9 | Staging is never connected to Sankhya production |
| 10 | The inspection is logged in `sankhya-spike.md` §8 (date, authorization, question, data touched, outcome) |

Claude Code and agents never perform or prepare such an inspection without the recorded authorization of condition 1.

### 10.2 Backups and recovery — APPROVED (OPS-2)

- Backups are encrypted; the secondary copy lives outside the primary failure domain. **[PROPOSED]** The secondary location uses credentials separate from the primary provider.
- **[PROPOSED]** Backups contain personal data: access restricted to named operators; restore tests use temporary instances destroyed after the test report.
- Backup failures and stale dumps raise alerts (backup monitoring).
- A backup counts only after a restore test succeeds; at least one before the pilot, then monthly.

---

## 11. Third-party processors (LGPD)

| Processor | Data | Phase | Status |
|---|---|---|---|
| Sankhya (ERP) | all ERP data | 0 | existing contract |
| Hosting / managed PostgreSQL provider | all application data | 0 | V-04 (Brazil strongly preferred for the primary database; external region only with LGPD/contract/encryption justification — OPS-6) |
| Object storage provider | files (PDFs, spreadsheets) | 0/1 | V-05 (Brazil region preferred — STACK-7) |
| Secondary backup location | encrypted database dumps | before pilot | V-04 (outside the primary failure domain — OPS-2) |
| Email provider | recipient addresses, email content | 0 | V-06 |
| Sentry | error events (scrubbed) | 0 | V-08 (region) |
| HIBP range API | 5-character password hash prefix (not personal data) | 0 | PROPOSED (AUTH-1) |
| GitHub, Expo/EAS | source code, build artifacts; no production data | 0 | — |
| Expo push service (exp.host) | push token, notification title and body (customer name, order number; never cost, margin or price) | 1 | registered 2026-11-26 (P-22); international transfer pending R67 legal review |
| CNPJ/CEP providers | company documents, postal codes | 1 | — |
| YouTube (Google) | viewer IP, browser/device data and the installation origin when a lesson video is opened ("Aprender"), only for a lesson with no video on the Force server; no business data sent by the Force | 1 | registered 2026-12-16 (owner request); international transfer pending R67 legal review. Lessons now play from the installation's own server (authenticated, manager track refused to other roles) |
| Google Workspace | user email/calendar content | 2 | — |
| Anthropic | minimized business data (P-14) | 3 | — |

- **[UNDECIDED R67]** legal review of international transfers and processor register — before the pilot.

---

## 12. Accepted risks

| Risk | Accepted because | Compensating controls |
|---|---|---|
| No 2FA (P-11) | Owner decision; user friction | Strong passwords, breached-password check, lockout, rate limits, server code (SRV-1), audit |
| Remote wipe is best effort | A device that never reconnects cannot be wiped | Encryption at rest, max offline period, immediate session revocation |
| Screen photos and manual copying | Not technically preventable | Scope limits exposure; audit; contractual controls outside the system |
| App login block for technical/operations accounts (`POST /auth/login` with `client: 'app'` answers 403 `app_not_permitted`) is bypassable by omitting `client` | It is a product rule, not a security boundary; those profiles hold no more data than their web access | Authorization stays server-side per request; a real guarantee needs the channel bound to the session (a new decision; device approval no longer exists, SRV-1); audit `auth.login.app_not_permitted` |

The no-2FA decision is revisited after any unauthorized-access incident or a change in user profile (spec §12.1).

---

## 13. Audit

Recorded events (spec §12.4, extended):
- login success, login failure, lockout, unlock;
- password reset requested/completed;
- user created, changed, deactivated; profile and permission changes;
- `config.server_code_rotated` (actor `cli`, SRV-1); session revoked; (device registered/approved/revoked: obsolete, SRV-1);
- order and customer approvals/rejections (Phase 1);
- discount-limit changes (Phase 1);
- imports and exports;
- automation changes (Phase 2);
- administrative actions.

Each entry records actor, action, entity, identifier, summarized before/after, IP, device, timestamp. Minimum retention 1 year.

---

## 14. AI (Phase 3)

- Calls originate only from the backend with the current user's permissions (P-14).
- Minimal necessary data; never passwords, secrets, tokens, cost or margin, or data outside the user's scope.
- Assistant tools are read-only.
- **[UNDECIDED R18]** knowledge-base documents filtered by profile.

---

## 15. Security review triggers

Changes in these areas require a `security-reviewer` pass before completion:

- authentication, sessions, password handling, lockout;
- server code (SRV-1), revocation, wipe, offline lock;
- the authorization policy, scope rules, new permissions;
- sync endpoints or bundle/scope-event logic;
- any response that could include cost, margin, exports or cross-portfolio data;
- secrets handling, environment configuration, CI/CD and deploy;
- Sankhya credentials or gateway authentication;
- new third-party processors or data sent to them;
- database network topology (private networking, any allow-listed endpoint fallback), hosting provider selection and backup locations;
- worker/API secret placement and job payloads that could carry personal or Sankhya data.

### 10.2 Public share surface (SHARE-1)

First unauthenticated surface: `/api/v1/public/share/*` (read link, product image by token, send order) and the SPA page `/p/*`. Authorised by the token alone; exempt from the server-code guard only for `getPublicShareLink`, `getPublicShareProductImage`, `submitPublicShareOrder` (enumeration test proves no other route is exempt). Controls: hash-only storage, constant-time compare, 7-day TTL, single use claimed atomically with the order, throttle per IP and per token (429 without body), neutral 404 for unknown/used/expired/revoked, strict zod bodies (max 64 KiB), server-side repricing, no cookies, `no-store`, `noindex`, `no-referrer`, token masked in API logs and absent from Caddy/nginx access logs and from audit (link id only), image served only for products the link customer can buy.

Accepted risks (SHARE-1): the customer name appears in the "Pedido do cliente" notification body (like other notifications); `/p/*` and `/public/share/*` have no access log at the edge (trade-off for keeping the token out of logs); throttle buckets are shared across clients behind one NAT; 400 (bad token format) vs 404 is distinguishable.

Public order tracking: besides the per-minute limits, an address that misses 100 times in a day (an IPv6 /48: 300) is refused until the window ends; customers behind one NAT share that budget.

Link lifetime and input (current code): the link also dies (neutral 404) when the creating seller's account is inactive, and when the customer leaves that seller's portfolio; free-text notes have control characters filtered.

Error logs (validated 2026-11-30 with `caddy:2`, v2.11.4, and `nginxinc/nginx-unprivileged:1.28-alpine`, API unreachable): Caddy's global runtime/error log (`deploy/staging/Caddyfile`) uses `format filter` that masks the token in `request>uri` (`/p/:masked`, `/api/v1/public/share/:masked/...`), drops the query string and deletes `Cookie`, `Authorization`, `Proxy-Authorization`, `X-Token`, `Referer` and `Set-Cookie`; the access log skips share paths (`log_skip`). nginx cannot mask the `request: "GET /..."` part of an error line, so `/p/` and `/api/v1/public/share/` send their error log to `/dev/null` (crit and above only): no token in nginx logs, at the cost of no nginx error log for those two routes (errors for every other route are still logged). Residual limit: errors raised before nginx selects a location (e.g. a malformed request line) use the server-level error log.
