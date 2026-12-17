# Sankhya Spike — Findings and Open Questions

**Responsibility of this file:** the record of what is **validated** about the company's Sankhya environment, which project decisions constrain the integration, and what still **needs validation**.

**Last updated:** 2026-10-05 (product photo transport: F-54, F-55; S1.7 added)

> **Public repository notice:** monetary values, volumes and counts in this document are illustrative or rounded; real figures, names and hosts of the first installation are kept outside the repository (`docs/public-repo-policy.md`). Validated relationships and rules are unchanged.

---

## 0. Rules for this document

1. Nothing about Sankhya behavior is assumed. A fact is recorded as VALIDATED only with evidence (documentation link, recorded sanitized response, or dated observation in the company's environment).
2. Documentation-level evidence is weaker than environment evidence. Such facts are marked "VALIDATED (docs)" and must be confirmed in the company's environment.
3. Table names are candidates, not API behavior. A table name alone never defines how the integration works.
4. TOP, company code, price rules, service names, mandatory fields, goal/commission sources are **never** invented. Unknown items stay NEEDS VALIDATION and block the features that depend on them.
5. Raw captures containing real data go to `.sankhya-raw/` (git-ignored) and are never committed. Only sanitized fixtures are committed (§6).

### Status values

| Status | Meaning |
|---|---|
| VALIDATED (env) | Observed in the company's Sankhya environment, with evidence |
| VALIDATED (docs) | Stated in official Sankhya documentation; confirm in the environment |
| NEEDS VALIDATION | Not yet validated — never presented as fact |
| HYPOTHESIS | An unproven explanation for a validated observation; never implemented as a rule |
| ARCHITECTURAL DECISION INPUT | A recommendation derived from validated observations, offered to the owner/architect; not itself an approved decision until recorded in `decisions.md` |

Project decisions about the integration are not Sankhya facts; their status (APPROVED / PROPOSED / UNDECIDED) comes from `decisions.md`.

---

## 1. Project decisions that constrain the spike

| Ref | Status | Topic | Detail |
|---|---|---|---|
| P-03 | APPROVED | Boundary | Web and mobile never communicate with Sankhya; Sankhya-specific implementation isolated behind `packages/sankhya` / `SankhyaGateway` |
| SNK-3 | APPROVED | Staging and development environment | Homologation if it exists; otherwise staging and local development use the fake gateway with sanitized fixtures (CI always fake); isolated real non-production environment added before the pilot if available; **pilot gate:** one real order write and one real partner write validated end-to-end outside production, otherwise a new decision (U-04); staging never connects to production; no production data in staging without approved sanitization; production as an environment strategy — including read-only — **REJECTED** |
| SNK-3 exception | APPROVED | Read-only production diagnostic inspection during a spike (U-03) | Only with owner authorization for that occasion and all conditions in `security-model.md` §10.1 (no adequate test environment, no writes, read-only credentials where possible, minimum data, no unnecessary copies, sanitized persistence, no credentials in Git, staging never connected, logged in §8). Exceptional diagnostic mechanism, not an environment strategy; never a substitute for the pilot write validation |
| SNK-4 | APPROVED | Write idempotency | Custom origin-id field(s) holding the Sales Force entity UUID of the order or account, checked before any retry (required); native idempotency in addition if S0 confirms it; heuristic primary matching **REJECTED**; observation field only as emergency fallback — owner authorization per incident, only records created while the custom field is unavailable (U-05…U-07); validated in S0 before any real order write |
| SNK-1 | PROPOSED | Integration boundary detail | Writes only via `integration_outbox` + worker; user reads from the mirror; synchronous API calls only from an allowlist (empty); Sankhya formats stay in `packages/sankhya` |
| SNK-2 | PROPOSED | Authentication | OAuth 2.0 client credentials + `X-Token` (F-01, docs level); legacy appkey/token not implemented; API per operation chosen by S1 |
| DATA-3 | PROPOSED | Mirror identifiers | Deterministic UUIDv5 from the Sankhya natural key; unique constraint on the natural key |
| SYNC-2 | PROPOSED | Mirror writes | Upsert only when content hash changed |

---

## 2. Validated facts

| ID | Fact | Status | Evidence | Confirm in environment |
|---|---|---|---|---|
| F-01 | The Sankhya API gateway authenticates with OAuth 2.0 client credentials: `client_id` and `client_secret` (Developer area) plus `X-Token` (Gateway settings screen in Sankhya Om). This replaces the appkey + token model. The response returns a bearer access token with an expiry. | VALIDATED (docs) | [Authentication reference](https://developer.sankhya.com.br/reference/post_authenticate) · [Changelog: new OAuth flow](https://developer.sankhya.com.br/changelog/novo-fluxo-de-autenticacao-com-oauth-20) · [How to obtain credentials](https://ajuda.sankhya.com.br/hc/pt-br/articles/39368763917463-Como-obter-as-credenciais-necess%C3%A1rias-para-integra%C3%A7%C3%A3o-via-API-Gateway) | Token lifetime in our environment; credential issuance for staging vs production |
| F-02 | F-01's OAuth 2.0 `client_credentials` + `X-Token` flow confirmed working against the Sandbox environment; an authentication attempt with Sandbox credentials against the production authentication endpoint was rejected (recorded by the previous spike session; a credential-only contact with production, no data, not logged in §8 — flagged for owner acknowledgement under SNK-3) | VALIDATED (env) | §9.1 | Token lifetime and issuance once staging/production credentials exist |
| F-03 | Sandbox access token `expires_in = 300` (~5 min); an expired token can produce HTTP 403; calls resume normally after renewing the bearer token | VALIDATED (env) | §9.1 | Confirm token lifetime is uniform across environments |
| F-04 | MGE gateway endpoint `.../gateway/v1/mge/service.sbr` reachable; `CRUDServiceProvider.loadRecords` and `DbExplorerSP.executeQuery` both respond for the Sandbox technical user used in this spike | VALIDATED (env) | §9.2 | Confirm the same services are permitted for the eventual integration user/profile |
| F-05 | `Parceiro` entity readable; fields CODPARC, CNPJ, CODVEND, ATIVO confirmed present | VALIDATED (env) | §9.3 | Bulk/incremental read and deletion detection (S1.2, S1.3) |
| F-06 | `Produto` entity readable; fields CODPROD, DESCRPROD, ATIVO, CODGRUPOPROD, CODVOL confirmed present | VALIDATED (env) | §9.4 | Bulk/incremental read and deletion detection (S1.2, S1.3) |
| F-07 | `GET /v1/precos/produto/{codprod}/tabela/{codtab}` returns a price for a product/table pair (value, unit, stock-location code `codigoLocalEstoque` — a location code, not a stock quantity; wording corrected in the S1 session, §9.31 —, controle); this validates the price-table query but does not by itself prove it is always the final transactional price of an order | VALIDATED (env) | §9.5 | S2.1, S2.2 — transactional price resolution rule |
| F-08 | `GET /v1/vendedores/{codvend}` returns seller fields (code, name, active, company, linked partner, manager) | VALIDATED (env) | §9.6 | Bulk/incremental read (S1.2) |
| F-09 | `CabecalhoNota` query returns order/invoice header fields (NUNOTA, NUMNOTA, CODPARC, CODVEND, TOP, TIPMOV, VLRNOTA, STATUSNOTA, PENDENTE); the general meaning of `STATUSNOTA`/`TIPMOV` values is NOT established from this small sample | VALIDATED (env) | §9.7 | S3 — full order lifecycle / state meanings |
| F-10 | Order→invoice linkage is item-to-item via entity `CompraVendavariosPedido` (physical table `TGFVAR`): fields NUNOTA, SEQUENCIA, NUNOTAORIG, SEQUENCIAORIG, QTDATENDIDA, STATUSNOTA; the destination item's `SEQUENCIA` is not guaranteed equal to the origin item's `SEQUENCIAORIG` | VALIDATED (env) | §9.8 | — |
| F-11 | `ItemNota` (TGFITE) entity readable with line-level commercial/fiscal fields; `loadRecords` paginates via `hasMoreResult`/`offsetPage` — a single response must never be assumed to contain all records | VALIDATED (env) | §9.9 | — |
| F-12 | For the TOP-1001 (order) document tested: `SUM(VLRTOT) − SUM(VLRDESC) = TGFCAB.VLRNOTA` closed exactly | VALIDATED (env) | §9.10 | Confirm across more TOPs before treating as general |
| F-13 | For the TOP-1101 (invoice) document tested: `VLRNOTA = SUM(VLRTOT) − SUM(VLRDESC) + VLRIPI`; the composition of `VLRNOTA` differs by TOP/document type — no single universal formula reconstructs it | VALIDATED (env) | §9.11 | Confirm across more TOPs; never hardcode one formula |
| F-14 | `PERCDESC` alone is not sufficient to reconstruct the effective discount: the same nominal percentage produced a different `VLRDESC` between an order and its resulting invoice for one item | VALIDATED (env) | §9.14, §9.15 | — |
| F-15 | TGFCAB fiscal fields (BASEIPI, VLRIPI, BASEICMS, VLRICMS) matched the sum of the corresponding TGFITE line values in both documents tested | VALIDATED (env) | §9.12, §9.13 | — |
| F-16 | TGFFIN financial titles: in 3 of 4 compared documents `SUM(TGFFIN) = TGFCAB.VLRNOTA` exactly; one document (NUNOTA 1231, TOP 1101) showed `SUM(TGFFIN) − VLRNOTA = R$ 0,20`, and no reviewed detail field (interest, embedded discount, fine, provision) accounts for it | VALIDATED (env) | §9.16, §9.17, §9.21 | Root cause of the R$ 0,20 divergence — unresolved, do not discard |
| F-17 | `TGFPPG` defines the configured installment schedule (count, term, percentage) per `CODTIPVENDA`, but the number of financial titles actually generated is not guaranteed to match the configured installment count (5 configured installments produced 4 titles in the case observed) | VALIDATED (env) | §9.20 | — |
| F-18 | TGFFIN/TGFCAB audit fields (DHMOV, DTALTER, CODUSU, ORIGEM) show a document and its financial titles altered by a different user shortly after inclusion; the mechanism (manual action, automatic routine, or another internal process) is NOT established | VALIDATED (env) | §9.22, §9.23 | Mechanism behind the post-inclusion alteration |
| F-19 | Sandbox database is Oracle 19c (SQL dialect: `TO_CHAR`, `OFFSET … FETCH`, `FETCH FIRST`); the data dictionary `TDDCAM` is readable through `DbExplorerSP.executeQuery`. A `DbExplorerSP` SQL error returns **HTTP 200** with `status = "0"` and an `ORA-…` `statusMessage` (never assume HTTP status signals failure). An unbounded `SELECT` is silently truncated at **5,000 rows** with `responseBody.burstLimit = true`. | VALIDATED (env) | §9.27 | Production database engine/version; whether the integration user may run `DbExplorerSP` (F-04) |
| F-20 | REST v1 list endpoints exist: `GET /v1/vendedores`, `GET /v1/parceiros/clientes`, `GET /v1/produtos` (query `page`, 0-based, fixed 50 items/page, response `pagination{page,offset,total,hasMore}`; `hasMore` is the **string** `"true"`/`"false"`; `pagina`, `pageSize`, `limit`, `offset` are ignored; `pagination.total` is the page item count, not a grand total; a page past the end of `vendedores` returned HTTP 404 with empty body) and the bulk price endpoint `GET /v1/precos/tabela/{codtab}?pagina=N` (1-based, `temMaisRegistros` boolean, 50 products/page plus appended alternate-unit rows so a page may hold 51–52 items; a page past the end returns HTTP 200 with 0 items). The endpoint families use **different pagination conventions**. `GET /v1/parceiros` and `GET /v1/precos/tabelas` returned 404 (not available). | VALIDATED (env) | §9.28 | — |
| F-21 | REST v1 partner and product lists are **not** complete snapshots of the source table (Sandbox): `parceiros/clientes` returned 5,850 rows / 5,805 distinct vs 5,800 `CLIENTE='S'` partners (46 partners missing, 45 rows duplicated in the tail); `produtos` returned 3,970 distinct of 4,000 (23 products missing, all `ATIVO='S'`, consistent with the 21 `USOPROD='S'` products plus the 2 that `loadRecords` also omits — not proven). `vendedores` returned exactly the 83 sellers of `TGFVEN`. No list is ordered by the primary key (order is deterministic across repeats but unspecified). | VALIDATED (env) | §9.28, §9.29 | Cause of the omissions/duplicates; behavior in production |
| F-22 | `CRUDServiceProvider.loadRecords` pages 50 rows (`hasMoreResult` string, `offsetPage`); no ordering parameter is honored (`orderBy`, `order` tested); `Parceiro` comes back in `CODPARC` order, `Produto` and `Vendedor` do not. Offset paging over a **large result** is unreliable: full `Parceiro` crawl = 5,991 rows / 5,950 distinct, 42 real partners missing (incl. `CODPARC` 0) and the last page (41 rows) returning already-seen codes; full `Produto` crawl = 3,991 distinct, 2 missing (`CODPROD` 300001, 300002, also absent when asked by explicit criteria). Windowed reads with a `DTALTER` criterion (507 / 3,315 / 82 rows) were complete, distinct and equal to SQL. Keyset `this.CODPARC > last` (page 0 only) was complete except `CODPARC` 0. | VALIDATED (env) | §9.29 | Root cause of the tail defect; behavior in production |
| F-23 | `DbExplorerSP.executeQuery` with an explicit `ORDER BY <full key>` + `OFFSET … FETCH` (or keyset) returned **complete, duplicate-free, run-to-run identical** sets for all entities: `TGFPAR` 6,000 rows in 12 pages of 500 (108–169 ms each), `TGFPRO` 4,000, `TGFVEN` 83, `TGFEXC` 6,300 in 7 pages of 1,000 (98–196 ms), including the keys the REST/`loadRecords` reads omit. | VALIDATED (env) | §9.29 | Whether this is an acceptable production read mechanism (owner/architect, §9.33) |
| F-24 | Partner (`TGFPAR`, entity `Parceiro`): PK `CODPARC` (6,000 rows, unique, range 0…10000000); `ATIVO` S 5,944 / N 48 (never null); `CLIENTE='S'` 5,800, `FORNECEDOR='S'` 5,756, both 5,735; `TIPPESSOA` F 161 / J 5,831; `CODVEND` never null (937 = 0), 0 orphans to `TGFVEN`; 293 partners point to an inactive seller. Inactive partners are returned by every read by default. | VALIDATED (env) | §9.30 | — |
| F-25 | Seller (`TGFVEN`, entity `Vendedor`, REST `vendedores`): PK `CODVEND` (83 rows, range 0…84); `ATIVO` S 61 / N 22; `CODPARC` 83 populated (77 ≠ 0), `CODGER` 83 populated (29 = 0, 3 self-referencing), `CODEMP` 81 populated (0 zeros), 0 orphans on partner and manager; the REST list, `loadRecords` and SQL returned the same 83 keys, inactive included. REST `nome` = column `APELIDO` (50/50 sampled), `codigoParceiro`=`CODPARC`, `codigoGerente`=`CODGER`, `codigoEmpresa`=`CODEMP`. | VALIDATED (env) | §9.30 | — |
| F-26 | Product (`TGFPRO`, entity `Produto`): PK `CODPROD` (4,000 rows, unique, range 0…300002); `ATIVO` S 3,800 / N 204 (inactive returned by default); `DESCRPROD`, `CODGRUPOPROD`, `CODVOL` populated on 100% (max description length 100), 0 orphans to `TGFGRU`/`TGFVOL`; `MARCA` 3,877, `NCM` 3,967, `REFERENCIA` 1,000 populated. REST `produtos` field mapping confirmed by equality: `nome`=`DESCRPROD`, `codigoGrupoProduto`, `volume`=`CODVOL` (`unidadeMedida` is **not** `CODVOL`), `marca`, `ncm`, `referencia`. | VALIDATED (env) | §9.30 | — |
| F-27 | Price model: `TGFNTA` (8 price tables, all `ATIVO='S'`, key `CODTAB`) → `TGFTAB` (12 **versions**, key `NUTAB`, columns `CODTAB`, `DTVIGOR`, `DTALTER`, `PERCENTUAL`, `CODTABORIG`) → `TGFEXC` (6,300 rows, key `(NUTAB, CODPROD)` unique; `CODLOCAL` always 0, `CONTROLE` always blank, `TIPO` always `V`; `VLRVENDA`, `DHALTREG`). No `TGFEXC` row references a missing product or version; 94 rows reference inactive products. Versions 1, 5, 9, 10 have no `TGFEXC` rows; the versions of `CODTAB` 2 and 9 carry `PERCENTUAL`/`CODTABORIG` and the REST price for them is numerically consistent with `PERCENTUAL` applied to the origin table's price (one product: origin 10,00 × 1,5 → 15,00; origin 12,00 × 2 → 24,00, illustrative values) — rule NOT established (S2). For each `CODTAB`, the price returned by REST equals the `TGFEXC` rows of the version with the latest `DTVIGOR ≤ SYSDATE` (`CODTAB` 5 → `NUTAB` 13: 1,610 rows compared, 0 differences; the older version `NUTAB` 11 differed on 14). `CODTAB` 7 and 8 exist in `TGFNTA` without `TGFTAB` versions and the REST price endpoints answer HTTP 400 (empty body) for them. | VALIDATED (env) | §9.31 | S2 — price resolution rule, `PERCENTUAL` semantics, future-dated versions (none exist in the Sandbox) |
| F-28 | Bulk price read `GET /v1/precos/tabela/5?pagina=N`: 76 pages, 3,790 rows / 3,786 distinct products (4 products repeated in alternate units CX/PT), ascending by `codigoProduto`, identical in two full runs (76/76 pages), 214–364 ms per page; only `ATIVO='S'` products are returned (3,786 of 3,800 active); products without a `TGFEXC` row in the effective version are returned with `valor = 0` (2,180 rows) — **`0` cannot be told apart from "no price"**; the payload carries no version (`NUTAB`), validity date or timestamp. | VALIDATED (env) | §9.31 | S2 — meaning of `valor = 0` |
| F-29 | Candidate change timestamps: `DTALTER` is populated on 100% of `TGFPAR` (6,000), `TGFPRO` (4,000) and `TGFVEN` (83), second granularity, **not unique** (distinct values 5,672 / 1,342 / 56; largest tie group 23 / 90 / 28), and ≥ `DTCAD` on all partners; `TGFEXC.DHALTREG` populated on 3,237 of 6,300 rows (51.5%; fully on `NUTAB` 11 and 13, mostly empty on `NUTAB` 6 and 12); `TGFTAB.DTALTER` exists; `TGFNTA` has no timestamp. Text formats: `DbExplorerSP` `ddMMyyyy HH:mm:ss`, `loadRecords`/REST `dd/MM/yyyy HH:mm:ss` (time zone not stated). Whether `DTALTER`/`DHALTREG` is bumped on **every** edit cannot be proven read-only. | VALIDATED (env) — existence/population/format; bump-on-edit NEEDS VALIDATION | §9.32 | Bump-on-edit for each entity (needs a controlled non-production edit — write, outside S1); time zone |
| F-30 | Incremental read mechanics: `loadRecords` with criteria `this.DTALTER >= ?` and parameter `{type:"D"}` returned exactly the SQL-counted rows (see F-22); SQL composite keyset `WHERE ts > :t OR (ts = :t AND pk > :k) ORDER BY ts, pk FETCH FIRST n ROWS ONLY` returned every row once for `TGFPAR` (6,000), `TGFPRO` (4,000), `TGFVEN` (83); keyed by `CODPROD` alone, `TGFEXC` lost a tied row (3,236 of 3,237) — the **full primary key must be the tie-breaker**. | VALIDATED (env) | §9.32 | — |
| F-31 | Authentication/errors: a bearer token past its 300 s lifetime is rejected with **HTTP 403** and body `{"error":{"codigo":"GTW3403","descricao":"Bearer Token inválido ou Expirado."}}` on REST and gateway alike; a malformed token also returns 403; a missing `Authorization` header returns 401; a new `/authenticate` call restores service. REST errors on bad path/parameter: 404 or 400 with an empty body. No HTTP 429, no rate-limit or `Retry-After` header was observed in ≈ 1,900 sequential requests (≤ ~5 req/s, no parallelism); responses expose only Kong tracing headers (`X-Kong-*`, `GTW-REQUEST-ID`). Absence of a limit signal is **not** a measured limit. | VALIDATED (env) — expiry/format; limits NEEDS VALIDATION | §9.27 | S0.2, S1.4 — actual quota |
| F-32 | Deletion signals: master rows are inactivated with `ATIVO='N'` (partners 48, sellers 22, products 204); no deletion flag column was found on the entities; the Sandbox database declares foreign keys to the master tables (`TGFPAR` 347, `TGFPRO` 299, `TGFVEN` 45, `TGFNTA` 32, `TGFTAB` 2) and no orphan reference exists from `TGFCAB` (partner, seller) or `TGFITE` (product); key-space gaps exist (e.g. 5,990 partners in 1…5999). Physical deletion of an **unreferenced** row cannot be tested read-only, and no deletion-log table was investigated. | VALIDATED (env) — signals; physical deletion NEEDS VALIDATION | §9.32 | Whether unreferenced rows are ever physically deleted in production; existence of a Sankhya deletion log |
| F-33 | User ↔ seller link (Sandbox): `TSIUSU` (PK `CODUSU`, 69 users, 116 columns) carries `CODVEND` (never null; 54 > 0, 15 = 0; all 54 match a `TGFVEN` seller; **declared foreign key** `TSIUSU.CODVEND → TGFVEN.CODVEND`). One user has at most one seller (single column). 53 distinct sellers are linked; one seller has 2 users (maximum 2), so seller → user is not one-to-one. Of the 83 sellers, 53 have a user (52 active, 1 inactive) and 30 have none (9 active, 21 inactive). Dictionary options of `TSIUSU.TIPOUSU`: 0 = Interface, 1 = Integração; the 54 linked users are all type 0; the 15 unlinked are 14 type 0 plus the single type 1 user. `TSIUSU.CODVEND` is labelled "Vendedor" in the dictionary. | VALIDATED (env) | §9.30 | Production data; whether the eventual integration user may read `TSIUSU` at all (F-04) |
| F-34 | User ↔ seller — what is **not** available or reliable (Sandbox): `TSIUSU.CODPARC` is 0/null on all 69 users (`TSIUSU → TGFPAR → TGFVEN.CODPARC` inference yields 0 matches; no user is inferable via partner); `TSIUSU` has no column named `ATIVO`, blocked or status (only `DTLIMACESSO`, an access-limit date: 4 null, 65 not past, 0 expired; and `DTULTACESSO`, null for 8 of the 54 linked users), so user activity is not directly expressed; among linked users 1 (non-expired limit) points to an **inactive** seller and 1 active seller is linked to a user with a null limit. `TGFVEN.CODUSU` (FK → `TSIUSU.CODUSU`; populated 82/83, 81 > 0, all matching a user) is **not** the reverse of `TSIUSU.CODVEND` (the two agree for only 2 of 81 sellers; 2 user codes are shared by several sellers; meaning unproven — do not use for scope). Document corroboration: of 364 `TGFCAB` rows with a seller, the including user (`CODUSUINC`) has a seller link in 234 and that seller equals the document's seller in only 35 (8 distinct including users overall), so the link identifies a person's seller code and does **not** describe who owns or creates documents. | VALIDATED (env) | §9.30 | Meaning of `TGFVEN.CODUSU`; business meaning of `DTLIMACESSO` |
| F-35 | `TGFPRO.USOPROD` dictionary (`TDDCAM` NUCAMPO 613): type `VARCHAR2(1)`, label "Usado como", option list in `TDDOPC` (domain `mge`): `1` Subproduto, `2` Prod. Intermediário, `V` Venda (fabricação própria), `T` Terceiros, `R` Revenda, `P` Em Processo, `O` Outros insumos, `M` Matéria prima, `I` Imobilizado, `F` Brinde (NF), `E` Embalagem, `D` Revenda (por fórmula), `C` Consumo, `B` Brinde, `4` Demonstração. The dictionary proves these labels only; it does not state which values a sales catalog should show. | VALIDATED (env) — labels; sellable rule NEEDS VALIDATION | §9.30 | Business confirmation of which values are sellable |
| F-36 | `USOPROD` observed in `TGFPRO` (4,000 products; ATIVO S / N): `V` 1,286 / 100, `2` 1,489 / 94, `M` 517 / 9, `R` 404 / 0, `C` 57 / 0, `S` 21 / 0, `E` 12 / 0, `3` 2 / 0, `1` 1 / 1; never null. Values **`S` (21) and `3` (2) are not in the dictionary option list**, so their meaning is unproven (the 21 `S` match the products the REST list omits, F-21). With a positive `VLRVENDA` in the effective version of `CODTAB` 5 (`NUTAB` 13): `V` 1,214 of 1,286 active, `R` 390 of 404, `2` 2 of 1,489, every other value 0 (1,600 of 3,800 active products priced). Appearing in `TGFITE` of a document with `TIPMOV='V'` (meaning of `TIPMOV` not established, F-09): `V` 790 of 1,286 active, `R` 77, `C` 5, `M` 2, `1` 1, `2` 0; with `TIPMOV='C'`: `2` 532, `R` 392, `V` 1,165, `M` 197, `C` 38, `E` 5. `ATIVO='S'` alone is **insufficient** to identify a sales catalog: 2,099 of the 3,800 active products carry a value other than `V`/`R` (`2` 1,489, `M` 517, `C` 57, `S` 21, `E` 12, `3` 2, `1` 1). | VALIDATED (env) — counts; sellable meaning NEEDS VALIDATION | §9.30 | Business rule for sellable values (owner); meaning of `S` and `3`; whether items of other values are ever sold |
| F-37 | `TGFVEN.TIPVEND` dictionary options: `S` Supervisor, `R` Representante, `C` Comprador, `E` Executante, `G` Gerente, `V` Vendedor, `T` Técnico. Observed: `V` 6, `R` 1, `G` 1, `C` 1 (all active) and null on 74 (52 active, 22 inactive) — so 52 of the 61 active sellers have no type and `TIPVEND` cannot be used to identify sellers. `TGFVEN.ATIVO` options: S = Sim, N = Não. | VALIDATED (env) | §9.30 | — |
| F-38 | Price-table structure (Sandbox, catalog + dictionary): `TGFNTA` PK `CODTAB` (8 logical tables: 0, 2, 3, 5, 6, 7, 8, 9); `TGFTAB` PK `NUTAB` (12 versions) with **declared FK** `CODTAB → TGFNTA` and `CODTABORIG → TGFNTA` (the origin of a derived table is a **logical table code**, not a version); `TGFEXC` PK `(NUTAB, CODPROD, CODLOCAL, CONTROLE)` (extends F-27; `CODLOCAL` always 0, `CONTROLE` blank); `TGFITE.NUTAB` is an FK to `TGFTAB` (the version an order item used). `TGFEXC.TIPO` is `V` on all rows and `PERCDESC` is 0/null on all rows (no per-row discount or type variation in the Sandbox). Versions per `CODTAB`: 0 → 5 (`NUTAB` 1, 2, 3, 7, 8), 2 → 2, 3 → 1, 5 → 2 (11, 13), 6 → 1, 9 → 1; `CODTAB` 7 and 8 have none. `TGFTAB.FORMULA` is empty on all 12 versions. `TGFTAB.DTVIGOR` carries a date (validity start); no end-date column was found. | VALIDATED (env) | §9.37 | Meaning of `TGFNTA.CODTABFLEX` (= 3 on `CODTAB` 3), `TGFNTA.CODTIPPARC`/`CODREG` (0 on all tables), `TGFTAB.FORMULA` (empty — semantics untested) |
| F-39 | Effective version rule (Sandbox, 2026-09-18): per `CODTAB` the effective version is the one with the **latest `DTVIGOR ≤ current database date`**. `CODTAB` 5 → `NUTAB` 13 (`DTVIGOR` 17/08/2026); the superseded `NUTAB` 11 (01/01/2026) is **still stored** with 1,600 rows, the same count as v13. No future-dated version exists (rule for future dates untested by data). The database clock reads UTC−03:00 (`TZR` −03:00, `DBTIMEZONE` +00:00). REST `GET /v1/precos/tabela/5?pagina=1` equalled SQL `NUTAB` 13 on 44 of 44 unique products (exact); the same page also equalled `NUTAB` 11 on the sample, so **the page sample alone cannot discriminate** v11 from v13 (the full-table comparison in F-27, 1,610 rows, can). Historical corroboration: all 13,000 order items carrying a `NUTAB` (`TIPMOV` P 9,309, V 4,066, C 4 — the parts sum to 13,379, not the reported 13,000; unreconciled, immaterial to the rule) reference the version that was the latest `DTVIGOR ≤ DTNEG` of the document (e.g. one partner's documents dated 08/07/2026 used `NUTAB` 11); an item therefore snapshots the version at creation. | VALIDATED (env) — rule and corroboration; behavior at a future-dated version, at the exact vigência instant and time-zone semantics NEEDS VALIDATION | §9.37 | Future-dated versions (none exist); whether "now" is the DB clock or the order date for a new order (S3) |
| F-40 | Customer → price table (Sandbox): `TGFPAR.CODTAB` is populated for 5,300 of 5,800 customers; among active customers `CODTAB` 5 → 5,100, 6 → 64, 3 → 25, null → 531. Corroboration on 13,000 versioned order items whose partner also has a `CODTAB`: the item's version belongs to **the partner's `CODTAB`** on 12,991 (`TIPMOV` P 9,097 items / 221 documents; V 3,894 / 83) and to another table on 34 (P 17 / 3 documents; V 17 / 3). Items whose partner has a null `CODTAB` exist (P 195 items / 8 documents; V 155 / 7). Other candidates are all empty or constant in the Sandbox: `TGFTPV.CODTAB`, `TGFPRO.CODTAB`, `TGFPAR.CODTABST`, `TGFEMP.CODTAB` null everywhere; `TGFNTA.CODTIPPARC`/`CODREG` 0 on all tables. Parameter `TSIPAR.TIPTABPRECOS` = 4 (dictionary label "Tabela de Preços por: Única / Região do Vendedor / Região do Par…"; value 4 **not decoded**); `TIPATUALTAB` 0, `CODTABVAREJO` 0, `RECPRECOTPV` 1. Multi-table context exists (10 of 320 documents used 2 tables; 5 of 182 partners used 2) with reason unproven. Items with an empty `NUTAB` exist on all `TIPMOV` C, D, E, F, J, O and on a few P/V. | VALIDATED (env) — `TGFPAR.CODTAB` is the table observed for 99.7% of comparable items; fallback for a null `CODTAB`, the 34 exceptions, and the meaning of `TIPTABPRECOS` 4 NEEDS VALIDATION | §9.37 | Default/fallback for customers without `CODTAB` (531 active customers); what selects a table other than `TGFPAR.CODTAB`; production configuration |
| F-41 | Derived tables (Sandbox): a `TGFTAB` version carrying `PERCENTUAL` + `CODTABORIG` has **no `TGFEXC` rows of its own** (`NUTAB` 5, 9, 10). Effective derived versions: `NUTAB` 9 (`CODTAB` 2 → origin `CODTAB` 3, `PERCENTUAL` 50) and `NUTAB` 10 (`CODTAB` 9 → origin `CODTAB` 5, `PERCENTUAL` 100); `CODTAB` 5 has no `PERCENTUAL`. Measured on REST page 1 (50 products each; 44 with a source price, 6 with `valor 0` and no source row): `CODTAB` 2 = origin price (effective `NUTAB` 6 of `CODTAB` 3) × (1 + 50/100), 44 of 44 within 0.005 (18 exact, max difference 0.005 — REST returns 2 decimals); `CODTAB` 9 = origin price (`NUTAB` 13) × 2, 44 of 44 exact. The unscaled comparison does not match. Rounding mode of the derived price, the choice of origin **version** when the origin table has several, multi-level chains, and the effect of `CODTABFLEX`/`FORMULA` are not measured. | VALIDATED (env) — multiplicative rule on 44 products per table; rounding, chains and origin-version choice NEEDS VALIDATION | §9.37 | Rounding mode of derived prices (S2.3); products beyond page 1; chains |
| F-42 | Zero / missing price states, `CODTAB` 5 effective `NUTAB` 13 (SQL vs REST, Sandbox): of 3,800 active products 1,600 have a positive `TGFEXC` row (1,604 with `USOPROD` V/R + 2 with `2`), 2,183 have **no row** (2,074 other use codes, 21 `S`, 2 `3`, 86 `V`/`R` incl. 72 `V`); the 204 inactive products have no row in `NUTAB` 13. There is **no `VLRVENDA = 0` or null row in `NUTAB` 13**; the only zero-value rows found are 2 in `NUTAB` 12 (`CODTAB` 6, products 5016 and 5017). REST returns `valor` 0 for a product without a row (single reads: product 0, and `S` product 537, whose row is also absent from the bulk list, F-21) **and** 0.0 for an explicit zero row (product 5016, `CODTAB` 6) — so over REST "no row" and "explicit zero" are **indistinguishable**; single reads answer HTTP 200 with the usual envelope (`codigo` "200", `numeroRegistros` 1). SQL is the only measured way to tell them apart. | VALIDATED (env) | §9.37 | Business meaning of a missing or zero price (hide / "no price" / block); REST behavior for an inactive product that has a row (none in the effective version) and for alternate-unit rows on a single read |
| F-43 | `GET /v1/precos/tabela/5?pagina=0` returns **HTTP 400 with an empty body** (`pagina` is 1-based; 0 is rejected, not treated as page 1). Resolves the open point in §9.28 / §9.36 item 9 for this endpoint only. | VALIDATED (env) | §9.28, §9.37 | — |
| F-44 | **Order-creation contract (Sandbox, one order).** Gateway service `CACSP.incluirNota` (module `mgecom`, JSON, bearer token) accepted a request with header fields `CODPARC`, `DTNEG`, `CODTIPOPER` (1001), `CODTIPVENDA` (11), `CODVEND`, `CODEMP` (1), `TIPMOV` (`P`), `OBSERVACAO` (free text) and **one** item with `CODPROD`, `QTDNEG`, `CODLOCALORIG`, `CODVOL`, `IGNOREDESCPROMOQTD`, under `itens.INFORMARPRECO = "False"`. Answer: HTTP 200, `status` "1", new key at `responseBody.pk.NUNOTA.$` (NUNOTA 2475), plus a `transactionId`. This is a **sufficient** field set for one customer/product/TOP/payment-type combination; omission of any single field was **not** tested, so it is not a proven minimum (`TGFCAB` has 70 and `TGFITE` 37 NOT NULL columns, the rest filled by Sankhya). | VALIDATED (env) — sufficiency for one case; minimum set, other TOPs/products/units NEEDS VALIDATION | §9.38 | Minimum mandatory set; TOP/company/payment choice for Sales Force (business, S0.4/S3.1); behavior on production configuration |
| F-45 | **State of an inserted order (Sandbox).** Immediately after `incluirNota` the header read `STATUSNOTA = 'A'`, `PENDENTE = 'S'`, `TIPMOV = 'P'`, TOP 1001; no `TSILIB` row (`NUCHAVE` = NUNOTA, `TABELA` = `TGFCAB`) existed. Sankhya stamped the current versions of the TOP (`DHTIPOPER` 12/08/2026 13:38:57) and of the payment type (`DHTIPVENDA` 10/07/2026 11:35:00). Nothing confirmed the order: `CACSP.confirmarNota` was **not** called (an extra write outside the authorized single test). | VALIDATED (env) — insertion state; confirmation flow NEEDS VALIDATION | §9.38 | Who confirms and how (S3.2); which TOP/payment settings trigger `TSILIB` releases (S4) |
| F-46 | **Transactional price, one case (Sandbox).** With `INFORMARPRECO = "False"` and no price/discount sent, the created item's `VLRUNIT` was **10.00 = the list price** of the effective version (`NUTAB` 13) of the customer's own `TGFPAR.CODTAB` (per the S2 contract, F-39/F-40); the item stored `NUTAB` 13. Sankhya resolved the price itself; the request carried no price. One product, quantity 1, one customer: **not** a general rule. Discount was **not exercised** (no `PERCDESC` sent); product `DESCMAX` = 12 was read as a candidate limit only. Historical items of the same product show `VLRUNIT` mostly equal to the list price with a separate `PERCDESC`; only 1 of 20 sampled items had a `VLRUNIT` (9.50) below it with `PERCDESC` 0 — mechanism unproven (HYPOTHESIS: discount/negotiated price entered manually). `INFORMARPRECO = "True"` (client-supplied price, requires `VLRUNIT`/`PERCDESC` per the docs) was **not** tested. | VALIDATED (env) — one case; rounding, quantity ranges, discounts, other tables, client-supplied price NEEDS VALIDATION | §9.38 | S2.1–S2.3 (general rule, 50–100 cases); discount authority and the meaning of `DESCMAX` (S4, R35/R36) |
| F-46a | **Discount on a written note (Sandbox, D-AK, 2026-11-09).** Note 2499 (first real write with a discount, sent with `INFORMARPRECO "False"`) stored `PERCDESC 0`, `VLRDESC 0`: the discount is only honored with `INFORMARPRECO "True"` plus `VLRUNIT`. Hand-made note 2500 (one product × 10, 8%, VLRUNIT 30,00; illustrative values): `VLRDESC 24,00` (= 10 × round2(30,00 × 8%) = 10 × 2,40), net 276,00, `TGFITE.VLRIPI 8,97` (3,25% of the NET line), `TGFCAB.VLRNOTA 284,97`, `VLRDESCTOT 0`, `VLRIPI 8,97`. Corrected payload (True + VLRUNIT + PERCDESC) not yet written for real. | VALIDATED (env, hand-made note); write NEEDS VALIDATION |
| F-47 | **Totals (Sandbox, one order).** Header `VLRNOTA` = **11.60**; item total 10.00; the 1.60 difference is **inferred** to be IPI computed at insertion (**HYPOTHESIS** — the IPI columns of the row were not separately reconciled before the order was removed). If so, for TOP 1001 as configured **today** `VLRNOTA` includes IPI at insertion, whereas the historical order in F-12 closed as `SUM(VLRTOT) − SUM(VLRDESC) = VLRNOTA`; the TOP definition in the Sandbox was last altered 12/08/2026 (`DHTIPOPER`, F-45), which is a HYPOTHESIS for the difference (not proven; older documents keep the totals rules of their time). Because the inserted total differed from the item total, the Sales Force client must not predict the total by a fixed formula (extends F-13). | VALIDATED (env) — the measured totals of one order; attribution of the 1.60 to IPI is a HYPOTHESIS; formula per TOP/version NEEDS VALIDATION | §9.38 | Tax simulation before an order exists (S2.4); which TOP-version totals rule applies in production |
| F-48 | **Financial titles at insertion (Sandbox).** One `TGFFIN` row was created synchronously with the unconfirmed order: `VLRDESDOB` = 11.60 = `VLRNOTA`, due date = `DTNEG` (18/09/2026), for payment type 11. Whether type 11 is configured as a single installment (`TGFPPG`) was **not** re-read, so the single title is an observation, not a rule (F-17 already showed titles ≠ configured installments). | VALIDATED (env) — one order | §9.38 | Installment generation rule per payment type (S3/S4) |
| F-49 | **Read-your-write.** `TGFCAB`, `TGFITE` and `TGFFIN` rows of the new order were readable through `DbExplorerSP` about 300 ms after the `incluirNota` answer, and a lookup by the test marker in `OBSERVACAO` returned exactly one header. | VALIDATED (env) — one order | §9.38 | Consistency under load (S0.2) |
| F-50 | **Cancellation of an unconfirmed order.** `CACSP.cancelarNota` (body `notasCanceladas`: `nunota` list, `justificativa`, `validarProcessosWmsEmAndamento`) on the pending order answered **HTTP 200, `status` "1"**, with `resultadoCancelamento.totalNotasCanceladas = "0"` — the note was **not** cancelled and the call reports success. The official documentation states a note must be confirmed to be cancelled (VALIDATED (docs)); the environment behaved consistently. **A cancellation result must be judged by `totalNotasCanceladas` (and a read-back), never by HTTP/`status`.** Cancellation of a **confirmed** order was **not** tested. | VALIDATED (env) — unconfirmed case only | §9.38, §9.39 | Cancellation of confirmed orders and how it is observed (`TGFCAN`, S3.4) |
| F-51 | **Delete of an unconfirmed order.** `CACSP.excluirNotas` with body `{"notas":{"nota":[{"NUNOTA":"2475"}]}}` (NUNOTA as a plain string, not `{"$":…}`; format taken from a **third-party** SDK, not from official documentation) answered HTTP 200, `status` "1", empty `responseBody`. Read-back afterwards: `TGFCAB` 0, `TGFITE` 0, `TGFFIN` 0, `TGFCAN` 0 rows for NUNOTA 2475 and 0 headers carrying the test marker — the order, its item and its financial title were **physically removed** and no cancellation record remains. The empty answer proves nothing by itself. | VALIDATED (env) — the Sandbox unconfirmed-order case | §9.38, §9.39 | Whether the integration user may delete in production (S0); delete leaves no audit trail — never a production compensation without an owner decision |
| F-52 | **Origin-id candidates on `TGFCAB` (Sandbox dictionary/catalog).** No unique index other than the PK (`NUNOTA`); `NUMNOTA` (NUMBER, NOT NULL) has only non-unique indexes; `OBSERVACAO` (VARCHAR2 4000, nullable, no index); custom nullable fields exist, among them **`AD_NUVIDYA` and `AD_VDYORIG` (VARCHAR2 100)**, `AD_OFFLINE` (VARCHAR2 100), `AD_STATUS` (VARCHAR2 10), `AD_OBS`/`AD_OBSINTERNA` (VARCHAR2 4000), `AD_DHCRIACAOVDY`/`AD_DHCONFIRMVDY` (DATE) — named after the outgoing sales-force system (`VDY`/`VIDYA`) — their origin is a **HYPOTHESIS** from the names; their exact use was not established and no written value was inspected in this session. **No database-level uniqueness** exists for any candidate, so a duplicate check must be done by the application before each retry (SNK-4). Whether `incluirNota` accepts a value for an `AD_` header field was **not** tested (it needed a second order). `transactionId` in the answer is per call; it is **not** an accepted idempotency key (nothing in the contract accepts it) and no native idempotency was observed — V-13 remains NEEDS VALIDATION because a deliberate duplicate was not allowed. | VALIDATED (env) — dictionary facts; usability of any field as origin-id NEEDS VALIDATION | §9.39 | V-11 (custom origin-id field feasibility, owner + Sankhya partner), V-13; owner decision on reuse of `AD_VDYORIG`/`AD_NUVIDYA` vs a new field |
| F-53 | **Sales Force domain has no ERP order/invoice history mirror (evolution worktree, code review, no Sankhya contact).** `packages/db/src/schema/mirror.ts` defines only `erpSeller`, `erpCustomer`, `erpProduct`, `erpPriceTable`, `erpPriceTableVersion`, `erpListPrice` — no `erpOrder`/`erpInvoice`/`erpSalesDocument` table. `packages/db/src/schema/orders.ts` (`sales_order`/`sales_order_item`) holds only Sales Force's own local drafts through `orderStatuses = ['draft','cancelled','queued','sent','rejected','unknown']` (Sales Force's own lifecycle, not a Sankhya document type); no TOP, `CODTIPOPER` or document-type column exists on either table; the module header comment states "nothing sends an order to the ERP in this slice"; `externalOriginId`/`erpNumber` are unpopulated placeholders for the future write path (SNK-5), not a read-back of ERP document type. `packages/domain` was grepped for `documentType`/`tipoDocumento`/`orçamento`/`invoice`/`quote`/`TOP`/`CODTIPOPER` (case-insensitive): 0 matches. This is a Sales Force codebase fact, not a Sankhya environment fact — recorded here because it directly bounds what a "document type" filter could ever show (§9.45). | VALIDATED (code, evolution worktree, 2026-09-28) | §9.45 | Confirms/extends the existing open scope question `roadmap.md` Q-02 ("mirror of financial titles, sales documents and goals/commissions" is not in the Phase 0 mirror entity map, §4) |
| F-54 | **Product photo storage and transport (Sandbox, read-only, 2026-10-05; provenance: owner-run probe `.claude/work/sankhya-photo-probe.mjs`, results pasted by the owner; no image content and no secret recorded here).** `TGFPRO.IMAGEM` is a **BLOB** (`USER_TAB_COLUMNS`; `TDDCAM` NUCAMPO 378 "Imagem", TIPCAMPO `B`). The only other LOB on `TGFPRO` is `GRADEPADRAO` (CLOB, not an image). No `AD_*` media field exists on `TGFPRO`. Sandbox volumes: 3,992 products, 1,755 with a non-empty `IMAGEM`; for the **sync-equivalent set** (the real `productSpec` WHERE) 1,700 products, of which 1,650 have a non-empty `IMAGEM` and 38 do not. **Proven transport:** `POST DbExplorerSP.executeQuery` (the already validated read flow) with `SELECT RAWTOHEX(DBMS_LOB.SUBSTR(IMAGEM, 2000, <1-based offset>)) AS H FROM TGFPRO WHERE CODPROD = <n>` in **2000-byte hex chunks** (2000 is the SQL `RAW` limit), assembled and checked against `DBMS_LOB.GETLENGTH(IMAGEM)`. Proof: CODPROD 15 (in the set) has `GETLENGTH` 40,768 bytes; all 40,768 bytes were retrieved, size match true, magic bytes PNG, detected `image/png`, structurally complete (IEND); the temporary file was removed. **NOT validated and NOT used:** the `.dbimage` URL, `loadRecords` for `IMAGEM`, attachment tables (`TSIATA`/`TLFANEXO`). | VALIDATED (env) — Sandbox only | `.claude/work/sankhya-photo-probe.mjs` (owner-run 2026-10-05, Sandbox, read-only); results pasted by the owner | Production volume and integration-user privileges on `IMAGEM` (NEEDS VALIDATION; no production contact authorized) |
| F-55 | **Product photo read adapter in `packages/sankhya` (implementation record, no Sankhya contact — tests use the in-memory mock only).** `readProductMediaSignatures` issues ONE batched keyset SELECT per page (`CODPROD > :after`, `ORDER BY CODPROD FETCH FIRST :limit ROWS ONLY`, limit capped at 200) with exactly the `productSpec(scope)` WHERE plus `IMAGEM IS NOT NULL AND DBMS_LOB.GETLENGTH(IMAGEM) > 0`, returning the length and five sampled 32-byte windows (`RAWTOHEX(DBMS_LOB.SUBSTR(IMAGEM, 32, <offset>))` at offsets 1, 25 %, 50 %, 75 % and `length-31`, each clamped to >= 1); the fingerprint is a sha256 computed locally over the decimal length and the window hex (no `DBMS_CRYPTO`). `readProductMediaBytes` reads the proven chunk statement sequentially through the serialized request path, verifies each chunk (even-length hex of the expected size), assembles exactly `expectedLength` bytes and re-checks `DBMS_LOB.GETLENGTH(IMAGEM)` once at the end; any deviation is `temporary` `media_changed_during_read` (retry later), non-hex data is `validation`, `expectedLength > maxBytes` is refused without a request (`permanent` `media_too_large`). **Residual risk:** an edit that keeps the length and leaves every sampled window identical is not detected by the fingerprint (a forced full re-verify is the mitigation). The statement shapes other than the F-54 chunk statement (batched signature SELECT, `GETLENGTH` re-check, `FETCH FIRST`, `GREATEST`/`TRUNC` offsets) combine functions proven individually in F-54 / F-19 and **on 2026-10-05 the same statements (SQL shape identical to `real/mapping.ts`) were run read-only against the Sandbox by an owner-run probe sent through stdin into the staging worker's environment (credentials only in memory), NOT by the new adapter code, which is not deployed there yet.** Evidence (no image content, no secret recorded): scope `CODPROD > 0 AND ATIVO = 'S' AND USOPROD IN ('V','R')` = 1,700 products, 1,650 with a non-empty `IMAGEM`; keyset pagination of 100 rows walked the whole set in 17 pages, 5.3 s, ascending, unique, no `burstLimit`, total 1,650 = the with-image count; small pages `[13,15,16]` then `[17,18,19]`; total announced size about 400 million bytes (min 12,336, max 3,913,336; none above 5 MiB; **457 above 256 KiB**); CODPROD 15: listed with length 40,768, read in 21 chunks of <= 2000 bytes, length re-check 40,768, PNG magic and `IEND` at the end, sha256 `d8ca455a…981b75`, and the signature fingerprint equals the fingerprint recomputed from the downloaded bytes; 43 `DbExplorerSP.executeQuery` calls, no write. **Not yet proven:** the new TypeScript adapter itself against the real Sandbox (needs the new code deployed to staging). | PARTIALLY VALIDATED — chunk (F-54), signature and length statements and the whole-set pagination VALIDATED (env, 2026-10-05); the new adapter code NOT yet executed against the Sandbox | `packages/sankhya`: `src/media.ts`, `src/real/mapping.ts`, `src/real/real-gateway.ts`, `test/product-media.test.ts` | Run the new adapter (bootstrap `--dry-run`) from staging once the new code is deployed there |

Facts F-02–F-18 come from the Sandbox validation session in §9 (2026-09-18); F-19–F-32 from the S1 closing session (§9.27–§9.33, same date); F-33–F-37 from the S1 follow-up on the user ↔ seller link and `USOPROD` (§9.30, same date; 9 Sandbox requests, read-only); F-38–F-43 from the S2 price-resolution session (§9.37, same date; 14 Sandbox requests, read-only); F-44–F-52 from the S3 controlled-order session (§9.38–§9.40, same date; 25 Sandbox requests, exactly one order write plus its cleanup); F-54 from the owner-run photo probe of 2026-10-05 (Sandbox, read-only) and F-55 from its adapter implementation record (no Sankhya contact); F-53 from a 2026-09-28 code review of the evolution worktree (no Sankhya contact — the planned TOP semantics investigation for this session was blocked, §9.44).

---

## 3. Spikes

Each spike has questions, an exit criterion and what it blocks; the status of each question is on its own row (S1–S3 are PARTIALLY VALIDATED as of 2026-09-18).

### S0 — Commercial and environment (with the Sankhya partner/executive)

**Start immediately; non-technical; long lead time.**

| # | Question | Status |
|---|---|---|
| S0.1 | Does a homologation environment exist for our Sankhya contract? If not, can an isolated real non-production environment (e.g. a separate test database) be provided through the partner, and at what cost? | NEEDS VALIDATION |
| S0.2 | What are the API request limits (per minute/hour/day, concurrency)? | NEEDS VALIDATION |
| S0.3 | Is there a cost per integration, per API user or per request? | NEEDS VALIDATION |
| S0.4 | Is the company authorized to create custom additional fields on the order header and partner records, and can the partner support it? | NEEDS VALIDATION |
| S0.5 | Does Sankhya offer native idempotency for document or partner insertion? | NEEDS VALIDATION |
| S0.6 | Maintenance windows and support channel for integration incidents | NEEDS VALIDATION |
| S0.7 | Can API credentials be restricted to read-only access (per user, profile or gateway configuration)? Needed for SNK-3 read-only inspections. | NEEDS VALIDATION |
| S0.8 | Do order header and partner records have observation/free-text fields usable for the SNK-4 emergency fallback, and can the custom origin-id field hold a 36-character UUID? | NEEDS VALIDATION |

- **Exit criterion:** written answers from the partner/executive recorded in §7.
- **Blocks:** S1–S6; SNK-3 (staging environment); SNK-4 (Sankhya writes).
- **Validation IDs:** V-11, V-13.

### S1 — API choice, reads and change detection

| # | Question | Status |
|---|---|---|
| S1.1 | For each operation, which API is used: REST v1 or gateway services? Criteria: support for custom fields, confirmation behavior, incremental reads, error messages. | PARTIALLY VALIDATED (Sandbox, reads only) — three read mechanisms measured per entity (F-19–F-23); REST/`loadRecords` unfiltered lists are incomplete, explicit-order SQL is complete; choice is an open ARCHITECTURAL DECISION INPUT (§9.33); custom fields and write-side criteria remain NEEDS VALIDATION (S0.4, S3) |
| S1.2 | For each Phase 0 mirror entity: service, filters, pagination, incremental cursor (change date, increasing key, other). | PARTIALLY VALIDATED (Sandbox) — source, PK, pagination, ordering and cursor candidates measured for the four entities (F-20–F-30, §4); bump-on-edit of the cursor NEEDS VALIDATION |
| S1.3 | How are deletions detected per entity? | PARTIALLY VALIDATED (Sandbox) — soft inactivation via `ATIVO` and FK protection measured (F-32); physical deletion of unreferenced rows NEEDS VALIDATION |
| S1.4 | Error format; behavior on rate limiting (status codes, headers, retry hints); authentication expiry behavior. | PARTIALLY VALIDATED (Sandbox) — error and expiry formats measured (F-19, F-31); rate-limit behavior NEEDS VALIDATION (no 429 observed at ≤ ~5 req/s; not a limit) |
| S1.5 | Measured latency and throughput per entity; feasibility of daily reconciliation within the night window. | PARTIALLY VALIDATED (Sandbox) — latencies and full-read durations measured (§9.34); Sandbox volume only, production volume and window NEEDS VALIDATION |
| S1.6 | Token lifetime and renewal behavior in our environment (confirms F-01). | VALIDATED (env)) — `expires_in` 300 s, expired/invalid token → HTTP 403 `GTW3403`, missing → 401, re-authentication restores service (F-31); production tenant NEEDS VALIDATION |
| S1.7 | Does `TGFPRO` have a trustworthy last-changed timestamp column usable to detect a changed photo (or any product change) without reading the image? NOT assumed: `DTALTER` or any other column is NOT validated for this purpose. Until answered, change detection for photos is the sampled fingerprint (F-55, with its residual risk) plus a forced re-verify. Also NEEDS VALIDATION: whether `DBMS_CRYPTO` hashing (e.g. `HASH(IMAGEM)`) is available to the API user (not used meanwhile). | NEEDS VALIDATION (Sandbox read-only dictionary query, owner-authorized) |
| S1.8 | **User/seller profile photo write (task "foto gravada no Sankhya", 2026-11-24).** Where and how can the Sales Force write a user's profile photo into Sankhya? NOT assumed: no table, column, service or entity is validated for a user/seller photo. Only the product image read is validated (`TGFPRO.IMAGEM`, F-54/F-55); `TSIUSU`/`TGFVEN` have no measured image column (§4 lists seller image as not measured) and no write service has been validated for any entity (SNK-4, V-11, V-13). Specific questions: (a) does `TSIUSU` or `TGFVEN` have an image/BLOB column (dictionary query on `USER_TAB_COLUMNS`/`TDDCAM`, read-only)? (b) is a photo owned by the user (`TSIUSU`) or by the seller/employee record, and which one maps to a Sales Force account (CFG-2)? (c) which service/entity writes a BLOB, size limit and accepted formats; (d) does the write expose an idempotency or origin-id mechanism (SNK-4/SNK-5), so a retry of (account, photoVersion) is duplicate-proof? (e) does the owner want the photo written at all, given Sankhya is not the CRM source of truth (P-03)? **How to validate:** owner runs a read-only dictionary probe in the Sandbox (same pattern as `.claude/work/sankhya-photo-probe.mjs`) answering (a)-(b) and pastes results; (c)-(d) need Sankhya vendor/partner confirmation; no Sandbox write without explicit owner authorization (SNK-6). **Owner-validated 2026-11-24 (read-only, no personal data):** (a)/(b) the photo is `TSIUSU.FOTO` (BLOB), owned by the user; PNG and JPEG content are both accepted and present. `ACCOUNTNOMEFOTO` could not be read: NEEDS VALIDATION, never filled. **Still NEEDS VALIDATION:** (c) the write wire (implemented as `CRUDServiceProvider.saveRecord`, entity `Usuario`, `localFields.FOTO` base64; unconfirmed), API user permission, size limit, refusal text; (d) no origin-id mechanism exists, the write is a state write guarded by the outbox `origin_id` and a newer-version check. **Implementation status:** implemented behind two closed flags (Sandbox only, owner opens; see `docs/implementation/profile-photo.md`); no Sandbox contact made. | PARTIALLY VALIDATED (field); wire NEEDS VALIDATION |

- **S1 closing session (2026-09-18, Sandbox, read-only):** measurements in §9.27–§9.34, facts F-19–F-32, mirror matrix in §4, minimum read contracts in §9.35, open items in §9.36. Overall S1 status: **PARTIALLY VALIDATED** — S1 cannot be closed as VALIDATED because the bump-on-edit semantics, physical deletion, production permissions/dialect and rate limits cannot be proven by read-only Sandbox calls.

- **S1 follow-up (2026-09-18, Sandbox, read-only, 9 HTTP requests):** the user ↔ seller link (F-33, F-34) and the meaning of `TGFPRO.USOPROD` (F-35, F-36) were measured for the first-UI slice (§9.30, §9.35, §9.36 items 7, 11, 12). S1 overall status unchanged (**PARTIALLY VALIDATED**).

- **Candidate tables to validate** (not assumptions): `TGFPAR` (partners), `TGFVEN` (sellers), `TGFPRO` (products), `TGFTAB` / `TGFEXC` (prices), `TGFCAB` / `TGFITE` (document header/items), `TGFFIN` (financial titles).
- **Exit criterion:** entity → method → cursor → deletion detection table (§4) filled with measured timings and recorded sanitized samples.
- **Blocks:** Phase 0 mirror implementation against a real environment (V-12).
- **Sandbox evidence (2026-09-18):** `Parceiro`, `Produto`, `vendedores` (REST v1) and `CabecalhoNota` / `ItemNota` / `TGFVAR` (via `loadRecords` / `DbExplorerSP.executeQuery`) confirmed reachable in the Sandbox, and `loadRecords` pagination behavior (`hasMoreResult`/`offsetPage`) confirmed (F-04–F-11, §9). This validates single-record/entity reachability only — incremental cursor and deletion detection per entity (S1.2, S1.3) remain NEEDS VALIDATION.

### S2 — Price resolution, rounding and taxes

| # | Question | Status |
|---|---|---|
| S2.1 | The real price resolution rule in the company's configuration: dependence on company, TOP, payment/negotiation type, partner or product exceptions, quantity ranges, region, partner-linked table, minimum price, maximum discount. | PARTIALLY VALIDATED (Sandbox, reads only) — **list-price** part measured: effective version (F-39), partner-linked table `TGFPAR.CODTAB` (F-40, 99.7% of comparable items), derived tables (F-41), zero/missing states (F-42). NEEDS VALIDATION: fallback for a null `CODTAB`, the 34 exceptions, `TIPTABPRECOS` 4, company/TOP/payment/region/quantity dependence, minimum price, maximum discount. **S3 end-to-end test (F-46): the transactional price of ONE created item (`INFORMARPRECO` false) equalled the list price of the customer's effective table (VALIDATED (env), one case)** |
| S2.2 | 50–100 real cases (customer, product, quantity, condition → Sankhya price), sanitized, recorded as acceptance tests for `packages/domain`. | NEEDS VALIDATION — **one** created-order case now exists (F-46: list price 10.00, `NUTAB` 13, quantity 1, no discount); descriptive corroboration otherwise (F-39, F-40: 13,000 historical items by version; 1,102 of 9,270 `P` and 798 of 4,045 `V` items with `VLRUNIT` ≠ the `TGFEXC` price, cause unproven); no sanitized case set recorded (only one order was authorized) |
| S2.3 | Rounding rule (per item or total) and decimal precision of prices, percentages and quantities. | NEEDS VALIDATION — `TGFNTA.DECVENDA` is 0 on all 8 tables and REST returns 2 decimals (0.005 differences on derived prices, F-41); one item with quantity 1 cannot show rounding; rounding mode and precision not established |
| S2.4 | Can Sankhya simulate taxes (IPI, ICMS-ST) for a quotation before an order exists? | NEEDS VALIDATION — **not tested** (no simulation service exercised). Observed only: the inserted order total exceeded its item total by 1.60, inferred to be IPI (F-47, HYPOTHESIS), i.e. taxes appear to exist after an order is created, not before |

- **Exit criterion:** recorded cases; rounding rule documented; R30 and R31 ready for decision.
- **Blocks:** pricing in `packages/domain`, quotations and orders (Phase 1); percentage/quantity precision in DATA-3.
- **S2 session (2026-09-18, Sandbox, read-only, 14 HTTP requests):** list-price contract measured in §9.37 (F-38–F-43). Overall S2 status: **PARTIALLY VALIDATED** — **VALIDATED (env) for the list-price rule as observed on the Sandbox sample** (structure, effective version, derived tables, zero/missing states, partner-linked table as the observed rule); **NOT validated** for the transactional order price, rounding, tax simulation, the fallback for customers without a table, and any production configuration.
- **S3 end-to-end result (2026-09-18, Sandbox, one order, §9.38):** the S2 list-price contract was confirmed end-to-end for one case (F-46). S2 overall stays **PARTIALLY VALIDATED** — the list price is VALIDATED (env) and one transactional price agrees with it; general transactional price, rounding, discounts, taxes simulation and the fallback table remain open.
- **Sandbox evidence (2026-09-18):** the price-table query (`GET /v1/precos/produto/{codprod}/tabela/{codtab}`) confirmed reachable (F-07, §9.5). It does not by itself validate the transactional price resolution rule — S2.1 and S2.2 remain NEEDS VALIDATION beyond the one case of F-46.

### S3 — Order lifecycle

| # | Question | Status |
|---|---|---|
| S3.1 | Mandatory fields for order insertion; TOP and company to use for Sales Force orders. | PARTIALLY VALIDATED (Sandbox, one order) — `CACSP.incluirNota` accepted a sufficient field set (F-44) with TOP 1001, `CODEMP` 1, payment type 11. **Not** validated: the true minimum set (no omission test), other TOPs/units, and whether TOP 1001/company 1/payment type 11 is the business choice for Sales Force orders (owner + S0.4; production may differ) |
| S3.2 | Is an inserted order pending confirmation? Who confirms, and how (API, manual, TOP rule)? | PARTIALLY VALIDATED (Sandbox) — an inserted order is pending: `STATUSNOTA` A, `PENDENTE` S, no `TSILIB` row (F-45). NEEDS VALIDATION: who confirms and how (`CACSP.confirmarNota` exists in the docs but was not called — the authorization covered one write), confirmation side effects, `TSILIB` releases |
| S3.3 | Invoicing: link between order and invoice document(s); partial invoicing; cut items. | NEEDS VALIDATION — not exercised in the S3 write test (the existing item-to-item `TGFVAR` link, F-10, is from historical documents only) |
| S3.4 | Cancellation after insertion and how it is observed. | PARTIALLY VALIDATED (Sandbox, unconfirmed order only) — `cancelarNota` is a silent no-op on a pending order (HTTP 200, 0 cancelled, F-50); `excluirNotas` physically removed the order with item and title (F-51); cancellation of a **confirmed** order and its `TGFCAN` record were **not** tested |
| S3.5 | Duplicate-proof write: origin-id field, native idempotency and duplicate detection before a retry (SNK-4, V-11, V-13). | PARTIALLY VALIDATED (dictionary only) — candidate fields exist, no DB uniqueness (F-52); writing an origin-id value and native idempotency **not tested** (no second order allowed) → NEEDS VALIDATION, **blocks real order writes** |

- **Exit criterion:** state diagram validated with one real order in the non-production environment.
- **S3 test session (2026-09-18, Sandbox, one order, §9.38–§9.40):** creation, read-back and cleanup were measured (F-44–F-52). Overall S3 status: **PARTIALLY VALIDATED** — insertion, pending state, list-price-based item pricing, totals with IPI, synchronous financial title, cancel/delete of an *unconfirmed* order are VALIDATED (env) for the Sandbox; confirmation, invoicing, cancellation of a confirmed order, origin-id write and native idempotency are NOT.
- **Blocks:** order submission and status tracking (Phase 1); R24, R25.
- **Sandbox evidence (2026-09-18):** order/invoice header fields, item-to-item linkage (TGFVAR), totals and fiscal mirroring rules observed by reading existing documents on TOP 1001 and TOP 1101 (F-09–F-16, §9). That reconnaissance was read-only; the controlled order creation followed later the same day (bullet above, §9.38). TOP 1000 and TOP 2209 were not exercised (§9.26).
- **Attempted follow-up on TOP semantics and TGFCAB usage (2026-09-28) — BLOCKED, no Sankhya contact (§9.44):** an owner-authorized read-only session was planned to query `TGFTOP` (CODTIPOPER, DESCROPER, TIPMOV, ATIVO) for TOPs 1000/1001/1101/2209 and confirm real `TGFCAB` usage frequency per TOP. The session's execution environment (Bash and PowerShell tool shells) had no `SANKHYA_BASE_URL`, `SANKHYA_ALLOWED_HOSTS`, client id/secret or `X-Token` set, and the repository has no `.env`/`.env.*` file to source them from (checked by existence only, per the hard-deny on reading those files) — unlike the 2026-09-18 sessions, which read credentials "from environment variables at run time" (§9.38) that were present then. No `/authenticate` call and no `DbExplorerSP`/`CRUDServiceProvider` request was attempted; nothing about TOP 1000, 1101, 2209 or `TGFCAB` usage frequency was queried or learned this session. **S3.1, S3.2, S3.3, S3.5 and the TOP 1000/2209 open item (§9.26) are UNCHANGED by this session** — do not read the "Last updated" date at the top of this document as new TOP evidence. A future session needs those credentials supplied to its execution environment (never via an agent reading `.env`) before this follow-up can run.

### S4 — Limit releases and credit

| # | Question | Status |
|---|---|---|
| S4.1 | Which native "liberação de limites" events can fire on orders (discount, credit, minimum price)? | NEEDS VALIDATION |
| S4.2 | Can a dedicated TOP for Sales Force orders avoid those events (or create them already released)? | NEEDS VALIDATION |
| S4.3 | The formula for available credit (limit, open titles, pending orders). | NEEDS VALIDATION |

- **Exit criterion:** R26 and R38 ready for decision.
- **Blocks:** approval flow and credit checks (Phase 1).

### S5 — Partner registration

| # | Question | Status |
|---|---|---|
| S5.1 | Mandatory partner fields in the company's configuration. | NEEDS VALIDATION |
| S5.2 | Coded address data (city, neighborhood, street) and how to resolve them from a postal code. | NEEDS VALIDATION |
| S5.3 | Fiscal data required (state registration, ICMS contributor indicator, tax regime, classification). | NEEDS VALIDATION |
| S5.4 | Definition of the custom idempotency field on the partner (depends on S0.4). | NEEDS VALIDATION |

- **Exit criterion:** field list split into seller-collected vs approval-completed data; R27 ready for decision.
- **Blocks:** new customer creation (Phase 1).

### S6 — Goals, positivization and commissions

| # | Question | Status |
|---|---|---|
| S6.1 | Where goals are stored; granularity (value/volume, period, product/group); update frequency. | NEEDS VALIDATION |
| S6.2 | Whether positivization exists as data in Sankhya or must be counted from invoices. | NEEDS VALIDATION |
| S6.3 | Where commissions are stored; forecast vs released; whether only available after period closing. | NEEDS VALIDATION |

- **Exit criterion:** source per indicator; R28 ready for decision.
- **Blocks:** goals, positivization and commissions screens (Phase 1).

---

## 4. Phase 0 mirror entity map

Filled by the S1 closing session from Sandbox measurements (2026-09-18, §9.27–§9.36). Frequencies are the spec's initial values (RF-SNK-1) and remain PROPOSED until S0.2 limits are known. Read methods below are what was **measured to work**; the mechanism to adopt is an open decision input (§9.33), not a choice made here.

| Sales Force entity | Sankhya source | Read method (measured) | Incremental cursor | Deletion detection | Proposed frequency | Status |
|---|---|---|---|---|---|---|
| Sellers | `TGFVEN` (PK `CODVEND`, 83 rows) — VALIDATED (env)) | REST `GET /v1/vendedores?page=` (complete, 2 pages) or `loadRecords` `Vendedor` (complete) or SQL — all returned the same 83 keys | Candidate `TGFVEN.DTALTER` (100% populated); at 83 rows a **full read each cycle** is cheaper than a cursor — VALIDATED as feasible | `ATIVO='N'` (22 of 83) returned by default; physical deletion NEEDS VALIDATION | 15 min | PARTIALLY VALIDATED |
| Customers / partners and portfolio | `TGFPAR` (PK `CODPARC`, 6,000 rows, 5,800 `CLIENTE='S'`) — VALIDATED (env)); portfolio = `TGFPAR.CODVEND` (F-24) | SQL with `ORDER BY CODPARC` + `OFFSET/FETCH` (complete, 12 × 500); `loadRecords` with `DTALTER` window (complete when result ≤ ~3.3k rows); **unfiltered REST/`loadRecords` crawl incomplete (F-21, F-22)** | Composite `(DTALTER, CODPARC)`, keyset — VALIDATED as a read mechanism (F-30); bump-on-edit NEEDS VALIDATION | `ATIVO='N'` (48); FK-protected rows (F-32); physical deletion NEEDS VALIDATION | 10 min | PARTIALLY VALIDATED |
| Products | `TGFPRO` (PK `CODPROD`, 4,000 rows) — VALIDATED (env)) | SQL with `ORDER BY CODPROD` (complete, 4,000); `loadRecords` windowed by `DTALTER` (complete); unfiltered REST list missed 23 active products, unfiltered `loadRecords` 2 (F-21, F-22) | Composite `(DTALTER, CODPROD)` — VALIDATED as a read mechanism; bump-on-edit NEEDS VALIDATION | `ATIVO='N'` (204); physical deletion NEEDS VALIDATION | 15 min | PARTIALLY VALIDATED |
| Price tables | `TGFNTA` (8 tables) → `TGFTAB` (12 versions, PK `NUTAB`) → `TGFEXC` (6,300 rows, PK `(NUTAB, CODPROD)`); derived tables resolved by REST price endpoint — VALIDATED (env)) | SQL over `TGFEXC` ordered by `(NUTAB, CODPROD)` (complete, 7 × 1,000, deterministic); REST `GET /v1/precos/tabela/{codtab}?pagina=` (76 pages for `CODTAB` 5, deterministic, `valor 0` ambiguous, no version) | `TGFTAB.DTALTER`/`DTVIGOR` per version + `TGFEXC.DHALTREG` (51.5% populated — **not sufficient alone**); a full 6,300-row read takes ~1 s of query time, so **full snapshot + hash diff** is the measured-viable strategy (S2 confirmed it: superseded versions stay stored, F-39, so the mirror must key rows by `(NUTAB, CODPROD)`, keep `TGFTAB` versions with `DTVIGOR`/`PERCENTUAL`/`CODTABORIG`, and resolve the effective version itself; derived tables have no `TGFEXC` rows, F-41 — proposal, NOT APPROVED); cursor NEEDS VALIDATION | No delete signal: a new `TGFTAB` version supersedes the old one (`DTVIGOR`); removed `TGFEXC` rows can only be seen by snapshot diff — NEEDS VALIDATION | 10 min | PARTIALLY VALIDATED |

Whether financial titles, sales documents and goals/commissions are mirrored in Phase 0 is an open scope question (`roadmap.md` Q-02).

**S3 note (2026-09-18):** after an order write the header, item and financial rows were readable through SQL within ~300 ms (F-49); the fields a document-status mirror would need first are `TGFCAB.STATUSNOTA` and `PENDENTE` (F-45). Whether sales documents are mirrored in Phase 0 stays the open scope question above (Q-02); nothing in this matrix changes.

**Sandbox evidence (2026-09-18):** single-record REST v1 reads were confirmed for `Parceiro` (candidate `TGFPAR`), `Produto` (candidate `TGFPRO`) and `vendedores` (candidate `TGFVEN`), and a price read for candidate `TGFTAB`/`TGFEXC` (F-05–F-08, §9.3–§9.6). This confirms the entities are reachable but does not validate bulk listing, incremental cursor or deletion detection for the mirror — the table's status column stays NEEDS VALIDATION per S1.2/S1.3.

---

## 5. Request limits and concurrency

| Item | Value | Status |
|---|---|---|
| Requests per time unit | — (≈ 1,900 sequential requests at ≤ ~5 req/s produced no throttling in the Sandbox; not a measured limit) | NEEDS VALIDATION (S0.2, S1.5) |
| Allowed concurrency | — (never tested; all S1 calls were sequential) | NEEDS VALIDATION |
| Rate-limit signal | No HTTP 429 or `Retry-After` observed (F-31); token expiry is HTTP 403 `GTW3403`; `DbExplorerSP` 5,000-row silent cap flagged by `burstLimit` (F-19) | NEEDS VALIDATION (S1.4) — rate-limit behavior; VALIDATED (env)) — expiry and cap signals |

Until measured, the worker serializes Sankhya requests and backs off on rate-limit and server errors.

---

## 6. Fixture policy

1. Raw responses are captured only into `.sankhya-raw/` (git-ignored), normally from a non-production environment. Captures from Sankhya production happen only inside an authorized read-only diagnostic inspection (SNK-3 exception, `security-model.md` §10.1), are limited to the minimum needed, are not copied elsewhere, and are logged in §8.
2. Before committing, fixtures are sanitized: CNPJ/CPF, names, trade names, addresses, emails, phones and free-text notes replaced with synthetic values; identifiers remapped consistently; monetary values kept only when needed by a test. **Documentation exception (DOC-1, 2026-09-18):** technical ERP identifiers and codes (e.g. `CODPARC`, `CODPROD`, `CODVEND`, `NUNOTA`, TOP, `CODTAB`/`NUTAB`) may stay in this document for reproducibility; names, legal identifiers and credentials remain sanitized. Committed fixtures keep the rule above.
3. Committed fixtures live in `packages/sankhya` with provenance: spike, operation, date, environment type.
4. Credentials, tokens and `X-Token` values never appear in fixtures, logs or this document.

---

## 7. Findings log

Append-only. One row per finding, with evidence.

| Date | Spike | Finding | Evidence | Recorded by |
|---|---|---|---|---|
| 2026-09-16 | — | F-01 authentication model from official documentation | Links in §2 | Decision session |
| 2026-09-18 | S1, S2, S3 | Sandbox validation session: confirmed auth/gateway reachability, `Parceiro`/`Produto`/`vendedores` reads, order↔invoice linkage via TGFVAR, `loadRecords` pagination, item/fiscal/financial totalization rules for TOP 1001 and TOP 1101 documents; recorded an unresolved R$ 0,20 financial divergence on one invoice (F-02–F-18) | §2 (F-02–F-18), §9 | Sandbox spike session |
| 2026-09-18 | S1 | S1 closing session (Sandbox, read-only, ≈ 1,900 requests): measured per-entity bulk reads, pagination, ordering determinism, change-timestamp candidates, deletion signals, price versioning and expiry/error formats. Unfiltered REST and `loadRecords` list reads are **incomplete** (partners −42/duplicated tail, products −2/−23); explicit-order SQL and narrow filtered windows are complete. S1 = PARTIALLY VALIDATED (F-19–F-32) | §2 (F-19–F-32), §4, §9.27–§9.36 | S1 closing session |
| 2026-09-18 | S1 | S1 follow-up (Sandbox, read-only, 9 requests): measured `TSIUSU.CODVEND → TGFVEN.CODVEND` (FK-backed, 54 of 69 users linked, one seller with 2 users, no partner route, no active flag) and the `USOPROD` option list vs observed values (`S` and `3` unlisted; 2,099 of 3,800 active products are not `V`/`R`). Both first-UI gaps refined, not decided (F-33–F-37) | §2 (F-33–F-37), §9.30, §9.35, §9.36 | S1 follow-up session |
| 2026-09-18 | S2 | S2 price-resolution session (Sandbox, read-only, 14 requests: 2 authenticate + 5 SQL + 7 REST; no limit hit; the only non-200 was the measured `pagina=0` HTTP 400). Measured: price-table structure and FKs, effective version = latest `DTVIGOR ≤ now` per `CODTAB` (superseded versions stay stored; historical items follow the same rule), partner `CODTAB` as the table on 99.7% of 13,000 comparable items, derived tables = origin price × (1 + `PERCENTUAL`/100) on 44 products per table, no zero/null price row in the effective `CODTAB` 5 version (REST `0` = "no row" indistinguishable from an explicit zero), `pagina=0` rejected. List price VALIDATED (env) for the Sandbox; transactional price, rounding, fallback table and taxes NOT validated. S2 = PARTIALLY VALIDATED (F-38–F-43) | §2 (F-38–F-43), §9.37 | S2 session |
| 2026-09-18 | S2, S3 | S3 controlled-order session (Sandbox only, 25 requests: 5 authenticate + 17 `DbExplorerSP` reads + 1 `CACSP.incluirNota` + 2 cleanup calls; no server limit hit, request budget used in full). Exactly **one** order was created (NUNOTA 2475, TOP 1001, one item, pending `A`/`S`, price = list price 10.00, `VLRNOTA` 11.60 with IPI, one financial title 11.60, no `TSILIB`), read back, then removed: `cancelarNota` was a silent no-op (0 cancelled) and `excluirNotas` deleted the order, item and title (all four table counts 0). **Final Sandbox state: the test order does not remain.** Origin-id, native idempotency, confirmation, invoicing and cancellation of a confirmed order were not tested. S3 = PARTIALLY VALIDATED (F-44–F-52) | §2 (F-44–F-52), §9.38–§9.40 | S3 session |
| 2026-09-28 | S3.1 (attempted) | **Zero Sankhya contact.** Owner authorized a read-only TOP-semantics/`TGFCAB`-frequency follow-up (TOPs 1000, 1001, 1101, 2209 and any other commercial TOP); the session's execution environment had no Sandbox credentials (`SANKHYA_BASE_URL`, `SANKHYA_ALLOWED_HOSTS`, client id/secret, `X-Token` all unset; no `.env`/`.env.*` file present in the worktree). No connection was attempted and no TOP/`TGFCAB` fact was queried or recorded — S3.1/§9.26 remain exactly as of 2026-09-18. Separately (no Sankhya contact needed), reviewed the evolution worktree's own schema/domain code and confirmed it has no ERP order/invoice history mirror and no document-type concept (F-53) | §2 (F-53), §3 (S3 note), §9.44–§9.45 | Attempted S3 follow-up session (blocked) |
| 2026-10-05 | S1 (product photos) | Owner-run read-only Sandbox probe (`.claude/work/sankhya-photo-probe.mjs`): `TGFPRO.IMAGEM` is a BLOB (1,755 of 3,992 products non-empty; 1,650 of the 1,700 sync-equivalent products); 2000-byte hex chunks via `DbExplorerSP.executeQuery` retrieved a 40,768-byte PNG intact (F-54). Adapter implemented in `packages/sankhya` against the in-memory mock only (F-55). Open: last-changed column and `DBMS_CRYPTO` availability (S1.7). No image content or secret recorded. | F-54, F-55, S1.7 | sankhya-integration-engineer (probe results supplied by the owner) |
| 2026-10-05 | S1 (product photos, protocol) | Owner-run read-only probe in the staging worker environment (Sandbox host, credentials in memory only, no file left): scope count 1,700 / with image 1,650; 17 pages of 100 signatures in 5.3 s; announced total about 400 million bytes, max 3,913,336, 457 images above 256 KiB; CODPROD 15 = 40,768-byte PNG, 21 chunks, length re-check, sha256 and fingerprint consistent. Protocol validated; the new adapter code not yet run against the Sandbox. | F-55 | owner-run; recorded by Claude |
| 2026-11-09 | S3 (order write) | **New finding, order 16 (Sandbox, owner-run).** `CACSP.incluirNota` with `INFORMARPRECO "True"`, 13 items (4 with `VLRUNIT` only, 9 with `VLRUNIT` + `PERCDESC` 5%/8%), was refused in 933 ms with `erp_refused_order`: "O campo 'Perc. desconto' deve ser informado." (recorded as `integration_outbox.last_error_message`). Conclusion: with `"True"` the ERP requires `PERCDESC` on every item; an item without discount needs `PERCDESC "0"`. Fix in `buildIncluirNotaBody` (D-AK addendum); the corrected payload is NEEDS VALIDATION until the owner runs it again. | Owner message with the refusal text, 2026-11-09; `decisions.md` D-AK | Claude Code |
| 2026-11-09 | S3 (order write) | **VALIDATED, order 16 re-run (Sandbox, owner-run).** `CACSP.incluirNota` with `INFORMARPRECO "True"` and `PERCDESC` on every item (`"0"` for the 4 items without discount; 4 items at 5 %, 5 at 8 %; one test customer, TOP 1001, IPI 3.25 % and 9.75 %) created NUNOTA 2506: `VLRNOTA` (value omitted), `VLRDESCTOT` 0, `STATUSNOTA` A. The 13 `TGFITE` rows (`PERCDESC`, `VLRDESC`, gross `VLRTOT`, `VLRIPI`) equal the `money.ts` result to the cent; the D-7 reread passed with no divergence. This closes the NEEDS VALIDATION of the previous row. **Resend of order A (NUNOTA 2498) via `ops-order-resend`:** the worker linked the existing note by origin, log "order already in the ERP: linked, not resent", `AD_FORCEORIGEM` duplicate query = 0 extra rows, no second note (SNK-4 resend criterion met). **Sequence:** NUNOTA 2504 and 2505 were consumed by the two refused attempts (Sankhya number sequence, no note). **Test notes to clean by IT in the Sandbox:** 2499, 2500, 2501, 2502, 2503, 2506 (2498 at the owner's choice). Decimal-quantity item of the order C script: to be confirmed (not part of this evidence). | Owner-run output pasted 2026-11-09; `decisions.md` D-AK | Claude Code |
| 2026-11-11 | Stage D (sales history) | **NEEDS VALIDATION (no Sankhya contact).** The sales-history mirror reads `TGFCAB`/`TGFITE` through configuration only: sale TOPs, return TOPs, valid note status (default `L`), date field (default `DTNEG`) and window (12 months). Questions for Vidya/the owner: (1) which TOPs are sales and which are returns for this installation; (2) is `STATUSNOTA` = `L` the only "valid note" status; (3) is `DTNEG` or `DTFATUR` the date that defines the sales month; (4) are returns booked against the same customer and seller as the sale. Nothing is assumed until answered; the entity stays unscheduled while no sale TOP is configured. | `apps/server/src/sync/sales-history-config.ts`, `deploy/staging/worker.env.example` | Claude Code |

---

## 8. Production diagnostic inspection log

Append-only. Every read-only inspection of Sankhya production (SNK-3 exception) is recorded here **before** it starts (authorization) and completed after it ends. No credentials, tokens or real customer data in this table.

| Date | Authorized by / reference | Spike question | Why no test environment suffices | Credentials read-only? | Data inspected (categories only) | Raw captures kept (location, deletion date) | Outcome / finding ID |
|---|---|---|---|---|---|---|---|
| 2026-12-08 | Owner, in the session chat ("Autorizo hoje, só leitura"), valid for 2026-12-08 only | Panel "Gestão": what separates Representantes from Televendas, supervisor, region, goal source; November 2026 totals against the owner spreadsheet | The proof compares real November totals; the Sandbox has no seller goals nor current invoices | No (the worker credential of production; only single SELECT statements sent) | Seller register, monthly/seller aggregates of notes and goals, dictionary of seller columns; no customer data | none | Completed; findings in §9.77 |
| 2026-12-08 (extended) | Owner, in the session chat: read-only SELECT authorization valid for the whole "Gestão" front until the panel is ready | Customer portfolio history, customer address levels, commission rules and percentages, alternative definitions for the November figures | Same as above | No (production worker credential; single SELECT only) | Aggregates of notes and orders, commission rule tables, address of partners aggregated by city/neighbourhood; no customer identification kept | none | §9.78 |
| 2026-12-17 | Owner, in the session chat ("Use a TGFITE_EXC (itens excluídos, só SELECT)") | Owner view: orders invoiced without some item | The team's practice of deleting items only shows in production data | No (production worker credential; single SELECT only) | Columns of the deleted-item table and monthly counts and totals of invoiced orders; no customer identification | none | §9.80 |
| not recorded (earlier spike session) | **Not an authorized inspection** — historical evidence only; owner ruling 2026-09-18 (SNK-6): it was not authorization for production access | Credential-only authentication attempt with Sandbox credentials against the production authentication endpoint (rejected) | n/a | n/a | none — no data requested | none | F-02, §9.1 |

---

## 9. Sandbox validation session — 2026-09-18

Practical validation run against the company's Sankhya Sandbox environment (not production — see §9.1). Findings are rolled up as F-02–F-18 in §2, cross-referenced from the relevant spikes in §3, and logged in §7. Names, legal ids and logins below are removed or pseudonymised; internal ERP codes (partner, seller, product, document and title numbers) are real Sandbox codes kept as evidence — the §6 rule 2 remapping was not applied; this session's raw capture, if any, belongs in `.sankhya-raw/` and is never committed.

### 9.1 Environment and authentication

Status: VALIDATED (env)

- Web test environment: `https://<company>-teste.sankhyacloud.com.br` (company-specific subdomain, redacted here)
- Sandbox API base: `https://api.sandbox.sankhya.com.br`
- Authentication endpoint: `POST /authenticate`
- Confirmed authentication: OAuth 2.0 `client_credentials` with Client ID, Client Secret and an `X-Token` header — confirms F-01 in the Sandbox, not just documentation.
- An authentication attempt against the production endpoint `https://api.sankhya.com.br/authenticate` with Sandbox credentials was rejected (recorded by the previous spike session): the credentials are environment-specific. It was a credential-only contact with production — no data was requested — and is recorded in §8 as a historical, non-authorized contact (owner ruling 2026-09-18, SNK-6). It must not be repeated without explicit owner authorization.
- Observed access token `expires_in = 300` (~5 minutes).
- An expired token can produce HTTP 403; calls resume normally after renewing the bearer token.
- **Action required:** the credentials/tokens used during this spike were exposed during testing and must be rotated before any real implementation work — owner ruling 2026-09-18 (SEC-1): considered exposed, rotated before the implemented runtime uses them, no current or replacement value stored in the repository, never wired into the runnable application (§6 rule 4 — no actual secret values are recorded here).

### 9.2 MGE gateway

Status: VALIDATED (env)

Validated endpoint: `https://api.sandbox.sankhya.com.br/gateway/v1/mge/service.sbr`

Services tested:

- `CRUDServiceProvider.loadRecords`
- `DbExplorerSP.executeQuery`

`DbExplorerSP.executeQuery` worked for the Sandbox technical user used in this spike; whether the eventual integration user/profile will have the same permission is not yet confirmed.

### 9.3 Partner (`Parceiro`)

Status: VALIDATED (env)

Test partner (sanitized): **TEST_PARTNER_234**

- CODPARC: 234
- CODVEND: 5
- ATIVO: S

Entity: `Parceiro`. The API also returned the partner's legal name and CNPJ; those values are not reproduced here (sanitized per §6 rule 2).

### 9.4 Product (`Produto`)

Status: VALIDATED (env)

- CODPROD: 4186
- Description: Produto Exemplo A
- ATIVO: S
- CODGRUPOPROD: 5000200
- CODVOL: PT

Entity: `Produto`.

### 9.5 Price

Status: VALIDATED (env)

Endpoint tested: `GET /v1/precos/produto/4186/tabela/5?pagina=1`

Result: product 4186, table 5, value R$ 10,00, unit PT, local stock 0, controle empty.

This validates the price-table query but does not by itself prove this is always the final transactional price of an order — contextual price rules still need validation in an order-creation spike (S2, S3; see §9.26).

### 9.6 Seller (`vendedores`)

Status: VALIDATED (env)

Endpoint: `GET /v1/vendedores/5`

Result (sanitized): CODVEND 5 — **SELLER_5**, active: true, company: 1, linked partner: 5240, manager: **MANAGER_83** (pseudonyms).

### 9.7 Partner TEST_PARTNER_234 — commercial history

Status: VALIDATED (env)

Query against `CabecalhoNota`. Documents found dated 08/07/2026:

| NUNOTA | NUMNOTA | CODPARC | CODVEND | TOP | TIPMOV | VLRNOTA | STATUSNOTA | PENDENTE |
|---|---|---|---|---|---|---|---|---|
| 1164 | 236 | 234 | 5 | 1001 | P | R$ 940,00 | L | S |
| 1202 | 54045 | 234 | 5 | 1101 | V | R$ 1.060,00 | L | N |
| 1229 | 260 | 234 | 5 | 1001 | P | R$ 950,00 | L | N |
| 1231 | 54051 | 234 | 5 | 1101 | V | R$ 1.058,00 | L | N |

Do not infer the general meaning of `STATUSNOTA=L`, or of every `TIPMOV` value, from this single small sample.

### 9.8 Order → invoice link via TGFVAR

Status: VALIDATED (env)

Entity `CompraVendavariosPedido`, physical table `TGFVAR`. Item-to-item linkage confirmed.

Fields: NUNOTA, SEQUENCIA, NUNOTAORIG, SEQUENCIAORIG, QTDATENDIDA, STATUSNOTA.

**Flow 1229 → 1231:** 37 links found, all pointing NUNOTAORIG 1229 → NUNOTA 1231. Confirms invoice 1231 originated from order 1229. The linkage is item-to-item; the invoice's `SEQUENCIA` is **not** assumed equal to the order's `SEQUENCIAORIG` (examples observed: invoice seq. 1 ← order seq. 33; invoice seq. 6 ← order seq. 27).

**Flow 1164 → 1202:** 33 links found; confirms invoice 1202 originated from order 1164.

### 9.9 Items (`ItemNota` / TGFITE)

Status: VALIDATED (env)

Entity `ItemNota`. Validated fields: NUNOTA, SEQUENCIA, CODPROD, QTDNEG, VLRUNIT, VLRTOT, VLRDESC, PERCDESC, CODVOL, PENDENTE.

Pagination: a query for NUNOTA 1229 and 1231 returned 74 total records — page 0: 50 records (`hasMoreResult = true`), page 1: 24 records (`hasMoreResult = false`). Every sync via `loadRecords` must handle `hasMoreResult` and increment `offsetPage`; a single response must never be assumed to contain all records.

### 9.10 Order 1229 — item totals

Status: VALIDATED (env)

37 items. VLRTOT R$ 1.000,00 − VLRDESC R$ 50,00 = R$ 950,00, matching `TGFCAB.VLRNOTA` exactly.

Formula observed for this document (TOP 1001): `SUM(VLRTOT) − SUM(VLRDESC) = VLRNOTA`.

### 9.11 Invoice 1231 — item totals

Status: VALIDATED (env)

37 items. VLRTOT R$ 1.000,00 − VLRDESC R$ 52,00 = net item total R$ 948,00.

Header: VLRDESCTOTITEM R$ 52,00, VLRIPI R$ 110,00, VLRNOTA R$ 1.058,00.

Formula observed for this document (TOP 1101): `1.000,00 − 52,00 + 110,00 = 1.058,00`, i.e. `VLRNOTA = net items + VLRIPI`.

**Important conclusion:** the semantics of `VLRNOTA` depend on the document/TOP. For TOP 1001 (order), VLRNOTA is the net item total and IPI already exists but does not compose it; for TOP 1101 (invoice), VLRNOTA = net items + IPI. Do not implement a single universal formula to reconstruct `VLRNOTA` in Sales Force (see §9.25). **Update (S3, F-47):** the one order created under TOP 1001 as configured today had `VLRNOTA` 1.60 above its item total (attribution to IPI is a HYPOTHESIS), so the TOP 1001 statement above holds for the historical documents measured in F-12 and is not proven for TOP 1001 today.

### 9.12 Order 1229 — fiscal (TGFCAB)

Status: VALIDATED (env)

VLRNOTA R$ 950,00; VLRDESCTOTITEM R$ 50,00; BASEIPI R$ 950,00; VLRIPI R$ 110,50; BASEICMS R$ 950,00; VLRICMS R$ 171,00. TGFITE line sums confirmed the same values.

### 9.13 Invoice 1231 — fiscal (TGFCAB)

Status: VALIDATED (env)

VLRNOTA R$ 1.058,00; VLRDESCTOTITEM R$ 52,00; BASEIPI R$ 947,70; VLRIPI R$ 110,00; BASEICMS R$ 948,00; VLRICMS R$ 170,60. TGFITE line sums confirmed the same values.

### 9.14 Change between order 1229 and invoice 1231

Status: VALIDATED (env)

Item-by-item comparison using the real TGFVAR linkage. Exactly one item (CODPROD 3547, order seq. 36 → invoice seq. 29) showed a commercial/fiscal difference. Quantity and unit price were unchanged (QTD 2 → 2, VLRUNIT R$ 50,00 → R$ 50,00, VLRTOT R$ 100,00 → R$ 100,00). Discount: order R$ 9,00 → invoice R$ 10,00 (+R$ 1,00), while `PERCDESC` stayed at 9 in both.

**Important conclusion:** `PERCDESC` alone is NOT sufficient to reconstruct the real discount amount — use the effective `VLRDESC` (see F-14, §9.25).

### 9.15 Fiscal detail of product 3547 (the changed item)

Status: VALIDATED (env)

| Field | Order 1229 seq. 36 | Invoice 1231 seq. 29 |
|---|---|---|
| VLRTOT | R$ 100,00 | R$ 100,00 |
| VLRDESC | R$ 9,00 | R$ 10,00 |
| PERCDESC | 9 | 9 |
| BASEIPI | R$ 91,00 | R$ 90,00 |
| ALIQIPI | 15 | 15 |
| VLRIPI | R$ 13,65 | R$ 13,50 |
| BASEICMS | R$ 91,00 | R$ 90,00 |
| VLRICMS | R$ 16,38 | R$ 16,20 |

This single item's change (discount +R$ 1,00) fully explains the fiscal variation observed between order 1229 and invoice 1231: BASEICMS −R$ 1,00, ICMS −R$ 0,18, BASEIPI −R$ 1,00, IPI −R$ 0,15.

### 9.16 Invoice 1231 — financial (TGFFIN)

Status: VALIDATED (env)

Titles: NUFIN 4553, 4554, 4555, 4556. Four equal installments of R$ 264,55, due 05/08, 12/08, 19/08, 26/08/2026.

Total TGFFIN: R$ 1.058,20. `TGFCAB.VLRNOTA`: R$ 1.058,00.

**Divergence: R$ 0,20.** This finding is preserved as an open, unresolved divergence (F-16) — see §9.17 and the hypothesis in §9.24. It must not be removed or treated as resolved without further environment evidence.

### 9.17 Financial detail fields of invoice 1231

Status: VALIDATED (env)

All four titles show VLRJURO, VLRDESC, DESPCART, VLRVENDOR, CARTAODESC, VLRDESCEMBUT, VLRJUROEMBUT, VLRMULTA, VLRMULTAEMBUT, VLRJURONEGOC, VLRMULTANEGOC, VLRPROV = 0, and VLRDESDOBCALC empty.

**Conclusion:** none of these detail fields explain the additional R$ 0,20 on the financial side.

### 9.18 Payment type

Status: VALIDATED (env)

Code 4 = BOLETO, active: true, subtype 2. The installments of invoice 54051 carry their own boleto data (barcode, "nosso número", digitable line) — this data must never be persisted unsanitized in a fixture or document.

### 9.19 Negotiation type

Status: VALIDATED (env)

TGFCAB: CODTIPVENDA 1, DHTIPVENDA 30/06/2026 11:37:44, description `PARCELADO - 0/28/35/42/49`. Configuration observed: SUBTIPOVENDA 3, TIPTAXA U, TIPJURO I, VENDAMIN 2500; TAXAJURO, TAXAJURSIM, TIPOJURSIM, ARREDPRIMEIRAPARC empty; NROPARCELAS empty at header level.

### 9.20 Configured installments (TGFPPG)

Status: VALIDATED (env)

`TGFPPG` for CODTIPVENDA 1:

| Seq | Term (days) | Percentage | Title type |
|---|---:|---:|---:|
| 1 | 28 | 20% | 4 |
| 2 | 35 | 20% | 4 |
| 3 | 42 | 20% | 4 |
| 4 | 49 | 20% | 4 |
| 5 | 0 | 20% | 4 |

Total configured: 100%. FORMULA was null on every observed installment. The documents analyzed generated **four** financial titles, not five.

**Conclusion:** the actual number of financial titles must not be inferred from `TGFPPG` alone (F-17) — financial generation can go through additional rules, edits or processing.

### 9.21 Financial comparison across the four documents

Status: VALIDATED (env)

| NUNOTA | TOP | CODTIPVENDA | VLRNOTA | TGFFIN titles | Sum TGFFIN | Difference |
|---|---|---|---|---|---|---|
| 1164 | 1001 | 1 | R$ 940,00 | 8 | R$ 940,00 | R$ 0,00 |
| 1202 | 1101 | 1 | R$ 1.060,00 | 4 | R$ 1.060,00 | R$ 0,00 |
| 1229 | 1001 | 1 | R$ 950,00 | 4 | R$ 950,00 | R$ 0,00 |
| 1231 | 1101 | 1 | R$ 1.058,00 | 4 | R$ 1.058,20 | **+R$ 0,20** |

`COUNT(TGFFIN)` must not be automatically interpreted as the count of valid/active installments (NUNOTA 1164 shows 8 title records).

**Conclusion:** the R$ 0,20 divergence is not a generic rule of TOP 1101 or negotiation type 1 — it is specific to the 1231 document/flow observed. It remains an open, unresolved finding and must not be discarded (F-16).

### 9.22 TGFFIN audit — invoices 1202 and 1231

Status: VALIDATED (env)

NF 54045 / NUNOTA 1202: titles NUFIN 4480–4483, DHMOV 08/07/2026 14:02:03, DTALTER 08/07/2026 16:19:47, CODUSU **USER_15**, ORIGEM E. Financial closes exactly with VLRNOTA.

NF 54051 / NUNOTA 1231: titles NUFIN 4553–4556, DHMOV 08/07/2026 16:46:43, DTALTER 08/07/2026 17:18:03 (installments 1–3) / 17:18:04 (installment 4), CODUSU **USER_0**, ORIGEM E. Financial ended R$ 0,20 above VLRNOTA.

### 9.23 TGFCAB audit — invoices 1202 and 1231

Status: VALIDATED (env)

| Field | NUNOTA 1202 | NUNOTA 1231 |
|---|---|---|
| NUMNOTA | 54045 | 54051 |
| TIPMOV | V | V |
| CODUSU | USER_15 | USER_0 |
| CODUSUINC | USER_15 | USER_15 |
| HRMOV | 162232 | 171801 |
| DTALTER | 08/07/2026 16:22:32 | 08/07/2026 17:18:02 |
| DHTIPOPER | 07/07/2026 08:18:15 | 07/07/2026 08:18:15 |
| DHTIPVENDA | 30/06/2026 11:37:44 | 30/06/2026 11:37:44 |
| AD_DHCRIACAOVDY | empty | empty |
| AD_DHCONFIRMVDY | empty | empty |

**Conclusion:** invoice 1231 was included under user USER_15, but the header's last recorded user became USER_0. The four financial titles of the same invoice also show their last alteration recorded by USER_0, right after the header change — this proves a later alteration recorded by USER_0. **Not established:** whether this was a manual action, an automatic routine, a process running under the USER_0 account, or another internal mechanism (F-18).

### 9.24 Hypothesis — the R$ 0,20 divergence

Status: HYPOTHESIS — NOT VALIDATED

Observed coincidence: invoice 1231's final BASEIPI (R$ 947,70) + order 1229's IPI (R$ 110,50) = R$ 1.058,20, which exactly equals the TGFFIN sum. The invoice's final IPI is R$ 110,00 (difference from R$ 110,50: R$ 0,50). But VLRNOTA uses the net commercial item total (R$ 948,00), not BASEIPI (R$ 947,70): `948,00 + 110,00 = 1.058,00`.

It was not proven internally which routine generated the R$ 1.058,20 figure. Recorded as hypothesis only: **the financial titles may have been calculated from an intermediate state prior to the final fiscal recalculation.** Do not implement any rule based on this hypothesis — it is not confirmed, and does not replace the open item in F-16.

### 9.25 Architectural inputs derived from this session

Status: ARCHITECTURAL DECISION INPUT — NOT APPROVED

Recommendations for the owner/architect to evaluate against `architecture.md` and `decisions.md`; they do not bind on their own until recorded there.

- **Totals:** do not reconstruct `VLRNOTA` with a universal formula; mirror the value Sankhya calculated (§9.11).
- **Discounts:** persist/mirror both `VLRDESC` and `PERCDESC`; never derive `VLRDESC` from `PERCDESC` alone (§9.14).
- **Fiscal:** mirror Sankhya-calculated values for BASEIPI, VLRIPI, BASEICMS, VLRICMS; do not build a proprietary fiscal engine in Sales Force (§9.12–9.15).
- **Financial:** treat TGFCAB and TGFFIN as related but independent states; do not assume `SUM(TGFFIN) = TGFCAB.VLRNOTA` — the real divergence must be representable (§9.16, §9.21).
- **Order → invoice:** use TGFVAR to trace origin, as `(NUNOTAORIG, SEQUENCIAORIG) → (NUNOTA, SEQUENCIA)`; never assume equal sequence numbers (§9.8).
- **Pagination:** every `CRUDServiceProvider.loadRecords` read must loop while `hasMoreResult = true` (§9.9).
- **Source of truth:** Sankhya remains the source of truth for customers after approval, sellers, products, prices, negotiation types, TOPs, submitted orders, invoices, financial titles and fiscal data; Sales Force must not silently "correct" inconsistencies that already exist in the ERP.

### 9.26 Follow-up questions raised by this session

Status: NEEDS VALIDATION — mapped to existing spikes, not new IDs

- Controlled order creation in the Sandbox; minimum mandatory fields for insertion; TOP and company to use → **S3.1**.
- Transactional price resolution and discount application during creation → **S2.1, S2.2**.
- Negotiation type behavior and the `NUNOTA` returned on an API-created order → **S3.1, S3.2**.
- Idempotency / duplicate order prevention; the custom `Sales Force origin id` field → **S0.4, S0.8, SNK-4**.
- Safe cancellation/deletion of a test order → **S3.4**.
- Behavior of TOP 1000 (orçamento) and TOP 2209 (ZFM) specifically — only TOP 1001 and TOP 1101 were exercised in this session → **S3.1**.
- API rate limits → **S0.2, S1.5** (§5).
- Credit rules; overdue titles / available credit → **S4.3**.
- Goals, positivization and commissions → **S6**.
- **Stock — flagged, not queued as a spike:** the session notes recorded "stock, if needed for some future rule" as a possible future question. `CLAUDE.md` hard invariants P-01/P-13 list stock queries/blocking as **out of scope** for this project. This note is preserved here only as a flagged item for the owner to resolve explicitly (drop it, or approve a scope exception) — it is not an active NEEDS VALIDATION question and must not be treated as authorized scope.

**S1 closing session (same date; §9.27–§9.36).** Status of everything below: VALIDATED (env)) where marked as measured; NEEDS VALIDATION otherwise. Sandbox only; no production access (§8 unchanged). Method: only `GET`s and pure-query `POST`s (`DbExplorerSP.executeQuery` `SELECT`, `CRUDServiceProvider.loadRecords`); no write of any kind; sequential requests, small pages, pauses; ≈ 1,900 authenticated requests in total; the bearer token was kept in process memory only. Counts, codes, field names and timings are recorded; no partner/company names, tax ids, contacts or addresses.

### 9.27 Environment, dictionary and error behavior

- Sandbox database dialect is Oracle 19c; `TDDCAM` (field dictionary) is readable via `DbExplorerSP` (F-19). SQL errors come back as HTTP 200 with `status = "0"` and an `ORA-…` message; an unbounded result is truncated at 5,000 rows and flagged `burstLimit = true` (F-19).
- Token: `expires_in = 300`; after expiry or with a malformed token the REST and gateway calls return HTTP 403 with error code `GTW3403`; a missing token returns 401; a new `/authenticate` restores service (F-31, S1.6).
- No HTTP 429 and no rate-limit header in ≈ 1,900 sequential requests at ≤ ~5 req/s. This is not a limit measurement (S0.2, §5).

### 9.28 REST v1 list endpoints

| Endpoint | Page param | Page size | Termination | Notes |
|---|---|---|---|---|
| `GET /v1/vendedores` | `page`, 0-based | 50 | `pagination.hasMore` = string `"false"`; a further page returns HTTP 404 | 83 sellers in 2 pages, complete |
| `GET /v1/parceiros/clientes` | `page`, 0-based | 50 | `hasMore` string | ≈ 117 pages; 5,850 rows, 5,805 distinct; incomplete + duplicated tail (F-21) |
| `GET /v1/produtos` | `page`, 0-based | 50 | `hasMore` string | ≈ 80 pages; 3,970 distinct of 4,000; incomplete (F-21) |
| `GET /v1/precos/tabela/{codtab}` | `pagina`, **1-based** | 50 products (+ alternate-unit rows) | `temMaisRegistros` boolean; page past the end = HTTP 200, 0 items | 76 pages for `CODTAB` 5; complete for active products (F-28) |

`page`/`pagina` are not interchangeable across endpoint families; `pageSize`, `limit`, `offset` are ignored. `pagina=0` on the price endpoint returns HTTP 400 with an empty body (F-43, VALIDATED (env)); `page=0`/`pagina=0` on the other endpoint families is unchanged (`page` is 0-based there). `GET /v1/parceiros` and `GET /v1/precos/tabelas` return 404. No change-timestamp filter parameter was found on the REST lists — NEEDS VALIDATION whether REST v1 supports one.

### 9.29 Pagination, completeness and ordering — measured

| Read | Result | Deterministic on repeat |
|---|---|---|
| `loadRecords` `Parceiro`, unfiltered, offset crawl | 5,991 rows / 5,950 distinct; 42 partners missing (incl. `CODPARC` 0); last page (41 rows) returns already-seen codes | Yes (same result twice) |
| `loadRecords` `Produto`, unfiltered crawl | 3,991 distinct; `CODPROD` 300001 and 300002 missing (also absent when requested by explicit criteria) | Yes |
| `loadRecords` `Vendedor`, unfiltered crawl | 83 / 83 | Yes |
| `loadRecords` with `this.DTALTER >= ?` (`{type:"D"}`) | 507, 3,315 and 82 rows: complete, distinct, equal to SQL count | Yes |
| `loadRecords` keyset `this.CODPARC > last` (page 0 only) | Complete except `CODPARC` 0 | Yes |
| REST lists (§9.28) | See F-21 | Yes (same order each run) |
| SQL `ORDER BY <full PK>` + `OFFSET … FETCH` | Complete and identical on two runs: `TGFPAR` 6,000 (12 × 500), `TGFPRO` 4,000, `TGFVEN` 83, `TGFEXC` 6,300 (7 × 1,000) | Yes |
| SQL composite keyset `(DTALTER, PK)` | Every row exactly once for `TGFPAR`, `TGFPRO`, `TGFVEN` | Yes |

- Repeating the **same page** returned the same rows on every read tested, so the defect is not non-determinism but a systematic omission/duplication at the tail of large offset crawls in the unfiltered `loadRecords`/REST reads. Root cause NOT established (NEEDS VALIDATION); do not rely on unfiltered offset pagination as a complete snapshot.
- `loadRecords` honors no ordering parameter (F-22). The `ItemNota` behavior from §9.9 is **not** generalized: each entity was measured on its own.
- Termination rules: `loadRecords` → `hasMoreResult` string; REST → `hasMore` string (v1 lists) or `temMaisRegistros` boolean (price). A reader must compare against the string `"true"`/`"false"`, not truthiness.

### 9.30 Entity facts (Partner, Seller, Product)

- **Partner `TGFPAR`** (F-24): PK `CODPARC` (6,000; 0…10,000,000). Customer flag `CLIENTE='S'` = 5,800. `CODVEND` (portfolio-owner candidate) never null, 937 = 0, 0 orphans; 293 partners point to an inactive seller. `CODTAB` (customer price-table candidate): among the 5,800 customers 531 null, none 0, 3 distinct tables, 0 orphans to `TGFNTA`; whether it drives the price a customer gets is NEEDS VALIDATION (S2). `LIMCRED` (credit **limit**, not available credit): 5,765 positive, 227 null. Null counts across all partners: `NOMEPARC` 0, `RAZAOSOCIAL` 44, `CGC_CPF` 1, `CODCID` 1 (null or 0), `TELEFONE` 275, `EMAIL` 6,000 (the column is empty on every partner — contact e-mail lives elsewhere, NEEDS VALIDATION). `TIPPESSOA` F 161 / J 5,831; `ATIVO` S 5,944 / N 48.
- **Seller `TGFVEN`** (F-25): PK `CODVEND` (83). `APELIDO` populated on 100%; `EMAIL` null on 31; `TIPVEND` null on 74. A seller links to a partner row (`CODPARC`, 83 populated). **User ↔ seller (follow-up, F-33, F-34):** the Sankhya user table `TSIUSU` has an FK-backed `CODVEND → TGFVEN.CODVEND` (54 of 69 users linked; ≤ 1 seller per user; 1 seller with 2 users); the partner route and `TGFVEN.CODUSU` are unusable/unproven; `TIPVEND` labels and `TIPOUSU` labels come from the dictionary (F-37). That is the **Sankhya** user, not the Sales Force login — how a Sales Force account is tied to a `CODVEND` is a design decision (§9.36 item 11), not a Sankhya fact.
- **Product `TGFPRO`** (F-26): PK `CODPROD` (4,000). `TGFPRO.CODTAB` exists but is null on all 4,000 products (no per-product table). `USOPROD` (label "Usado como", 15 dictionary options) was enumerated in the follow-up: 9 values are used, two of them (`S`, `3`) absent from the dictionary, and `ATIVO='S'` alone does not identify a sales catalog (F-35, F-36); which values are sellable is a business rule, still NEEDS VALIDATION (§9.36 item 12). EAN: only 17 `TGFBAR` rows — not a usable coverage (NEEDS VALIDATION).

### 9.31 Price model and resolution — measured

See F-27, F-28. In addition: the rule "latest `DTVIGOR ≤ SYSDATE` per `CODTAB`" reproduced the REST price exactly for `CODTAB` 5. Effective versions resolved (max `DTVIGOR` ≤ now): `CODTAB` 0 → `NUTAB` 8, 2 → 9, 3 → 6, 5 → 13, 6 → 12, 9 → 10; no future-dated version exists in the Sandbox. `codigoLocalEstoque` returned by the single-price read (F-07) is a stock-**location** code; `TGFEXC.CODLOCAL` is 0 on all rows. Whether the price a customer pays follows the `CODTAB` of the partner, of the product, of the negotiation or of the TOP was NOT established by S1; the S2 measurements are in §9.37 (partner `CODTAB` is the observed table for 99.7% of comparable historical items, F-40; the other candidates are empty in the Sandbox).

### 9.32 Change detection and deletion — measured and unproven

- Candidates: `TGFPAR.DTALTER`, `TGFPRO.DTALTER`, `TGFVEN.DTALTER` (100% populated, second granularity, ties up to 23 / 90 / 28 rows, dictionary type `H` datetime); `TGFTAB.DTALTER`/`DTVIGOR`; `TGFEXC.DHALTREG` (51.5%). `TGFNTA` has no timestamp. Many rows share a timestamp (bulk-modification history), so ties are real, not theoretical (F-29).
- The cursor must be composite `(timestamp, full primary key)` (F-30); a single-column tie-breaker lost a row on `TGFEXC` (composite PK).
- **Not proven (needs a controlled non-production edit, outside S1):** that `DTALTER` changes on every kind of edit (including batch routines, imports, triggers or direct SQL), that it is server-side, and its time zone. Until then a `DTALTER` cursor is an **optimization** to be complemented by a periodic full reconcile (hash diff) — consistent with SYNC-2 and DATA-3 (both PROPOSED), not a new decision.
- Deletion: soft inactivation via `ATIVO` (F-32). The Sandbox declares foreign keys from other tables to the masters, so referenced rows cannot be deleted; unreferenced rows may be. An absent row in a full snapshot is the only observable delete signal (NEEDS VALIDATION whether Sankhya deletes physically in production, and whether a deletion log exists).

### 9.33 Architectural inputs derived from S1

Status: ARCHITECTURAL DECISION INPUT — NOT APPROVED. Owner/architect to evaluate against SNK-1/SNK-2 (PROPOSED) and record in `decisions.md`; none of it binds now.

1. **Read mechanism.** Measured: only `DbExplorerSP` SQL with explicit `ORDER BY <full PK>` gave complete, deterministic full reads; unfiltered REST and `loadRecords` reads lost rows. Options: (a) SQL via `DbExplorerSP` for mirror reads (requires the production integration user to be permitted to use it, and is dialect-dependent — Oracle in the Sandbox; production dialect NEEDS VALIDATION); (b) `loadRecords` restricted to `DTALTER`-windowed reads plus a keyset/PK reconciliation; (c) REST lists only with a completeness check against a count. Recommendation: **do not use an unfiltered REST/`loadRecords` crawl as the only read of any mirror entity**; whichever mechanism is chosen, every full or incremental read needs a completeness check (count / key-set comparison) and must fail closed on mismatch. Whether ad-hoc SQL is acceptable as a normal integration surface is an owner decision (security/support implications of a raw-SQL service in the worker: read-only account, allow-listed statements → `security-reviewer`).
2. **Incremental strategy per entity (proposal):** Partner and Product — composite keyset `(DTALTER, PK)` with an overlap window plus a scheduled full reconcile; Seller — full read each cycle (83 rows); Price — full snapshot of `TGFEXC` plus content-hash diff, version resolved by `TGFTAB.DTVIGOR`; derived-price tables resolved per S2.
3. **Mirror must model `ATIVO`** and never hard-delete on absence from one read; mark stale only after a confirmed full reconcile.
4. **Mirror the price version** (`NUTAB`, `DTVIGOR`) and store "no price" distinct from `0` (the REST bulk endpoint cannot).
5. **Time handling:** store the raw timestamp string and interpret it in one configured zone once verified (NEEDS VALIDATION).

### 9.34 Performance (Sandbox, measured)

| Read | Volume | Pages / requests | Time | Errors |
|---|---|---|---|---|
| SQL `TGFPAR` full | 6,000 rows | 12 pages × 500 | 108–169 ms per page | none |
| SQL `TGFPRO` / `TGFVEN` full | 4,000 / 83 | few pages | not itemized per page | none |
| SQL `TGFEXC` full | 6,300 rows | 7 × 1,000 | 98–196 ms per page, identical on 2 runs | none |
| REST price `CODTAB` 5 full | 3,790 rows | 76 pages (× 2 runs) | 214–364 ms per page | none |
| REST / `loadRecords` list crawls | ≈ 5.9k partners, ≈ 4k products | ≈ 117 / 120 / 80 pages | not itemized per page | none, apart from the 404 after the last `vendedores` page |

A full Sandbox mirror of the four entities through SQL is on the order of tens of requests, which supports a daily full reconcile inside a night window; production volume and the effect of parallelism/limits are NEEDS VALIDATION (S0.2, S1.5).

### 9.35 Minimum read contracts for the first UI slice (documentation only)

Source column = Sankhya column confirmed in the Sandbox dictionary (`TDDCAM`). "Null" = null count measured in the Sandbox. Availability: **AVAILABLE** (read and mapped), **PARTIAL**, **UNAVAILABLE** (another spike unresolved). Blueprint screens W-07, W-08, W-14 were used only to choose fields.

**Seller identity / scope**

| Field | Source | Type | Null / evidence | Availability |
|---|---|---|---|---|
| sellerCode | `TGFVEN.CODVEND` | integer | PK | AVAILABLE |
| displayName | `TGFVEN.APELIDO` | string | 0 null of 83 | AVAILABLE |
| active | `TGFVEN.ATIVO` | S/N | never null | AVAILABLE |
| managerCode | `TGFVEN.CODGER` | integer | 29 = 0, 3 self-referencing | AVAILABLE (0 = none; hierarchy vs. R35/R36 UNDECIDED) |
| partnerCode / company | `TGFVEN.CODPARC` / `CODEMP` | integer | 83 / 81 populated | AVAILABLE |
| sellerType | `TGFVEN.TIPVEND` | string | 74 null (52 of 61 active); dictionary labels S/R/C/E/G/V/T (F-37) | AVAILABLE; cannot identify sellers (mostly null) |
| Sankhya user ↔ seller link | `TSIUSU.CODVEND → TGFVEN.CODVEND` (FK) | integer | 54 of 69 users linked, ≤ 1 seller per user, 1 seller with 2 users; no partner route; no active flag (F-33, F-34) | AVAILABLE as a Sankhya-side reference only; Sales Force account ↔ `CODVEND` mapping is an open design decision (§9.36 item 11) |
| portfolio scope of a seller | `TGFPAR.CODVEND` | integer | never null, 937 = 0 | AVAILABLE as the partner's assigned seller; whether it is the portfolio rule is a business decision (open) |

**W-07 Customer portfolio (list) and W-08 Customer detail**

| Field | Source | Type | Null / evidence | Availability |
|---|---|---|---|---|
| customerCode | `TGFPAR.CODPARC` | integer | PK, 6,000 | AVAILABLE |
| isCustomer | `TGFPAR.CLIENTE` | S/N | 5,800 = S | AVAILABLE |
| tradeName | `TGFPAR.NOMEPARC` | string | 0 null | AVAILABLE |
| legalName | `TGFPAR.RAZAOSOCIAL` | string | 44 null | AVAILABLE |
| taxId | `TGFPAR.CGC_CPF` | string | 1 null | AVAILABLE (sensitive; masking per `security-model.md`) |
| personType | `TGFPAR.TIPPESSOA` | F/J | never null | AVAILABLE |
| active | `TGFPAR.ATIVO` | S/N | never null | AVAILABLE |
| blocked flag | `TGFPAR.BLOQUEAR` | S/N | column exists; values not measured | NEEDS VALIDATION (S4) |
| sellerCode | `TGFPAR.CODVEND` | integer | never null | AVAILABLE |
| city / address | `TGFPAR.CODCID`, `CODEND`, `NUMEND`, `CODBAI`, `CEP` | integer/string | `CODCID` 1 null; lookup tables not measured | PARTIAL — lookups NEEDS VALIDATION |
| phone | `TGFPAR.TELEFONE` | string | 275 null | AVAILABLE |
| e-mail | `TGFPAR.EMAIL` | string | null on all 6,000 | UNAVAILABLE here (contacts source NEEDS VALIDATION) |
| price table | `TGFPAR.CODTAB` | integer | 531 null of 5,800 customers (531 of the active ones); the partner's table on 12,991 of 13,000 comparable historical items (F-40) | AVAILABLE as the observed table; fallback for null `CODTAB` NEEDS VALIDATION (S2.1) |
| credit limit | `TGFPAR.LIMCRED` | number | 227 null | AVAILABLE as a limit only |
| **available credit** | — | — | needs open titles and orders | UNAVAILABLE (S4.3) |
| **overdue titles** | `TGFFIN` (not read by S1) | — | — | UNAVAILABLE (S4, Q-02) |
| **last purchase / history** | `TGFCAB` (not read by S1) | — | — | UNAVAILABLE (Q-02) |
| pipeline status (`lead … cliente`) | Sales Force | — | not a Sankhya field (P-19) | Sales Force owned |
| changedAt (sync) | `TGFPAR.DTALTER` | datetime | 100% populated | AVAILABLE (bump-on-edit NEEDS VALIDATION) |

**W-14 Product catalog**

| Field | Source | Type | Null / evidence | Availability |
|---|---|---|---|---|
| productCode | `TGFPRO.CODPROD` | integer | PK, 4,000 | AVAILABLE |
| description | `TGFPRO.DESCRPROD` | string (≤ 100) | 0 null | AVAILABLE |
| group | `TGFPRO.CODGRUPOPROD` → `TGFGRU` | integer | 0 null, 0 orphans | AVAILABLE (group description lookup not itemized) |
| unit | `TGFPRO.CODVOL` → `TGFVOL` | string | 0 null, 0 orphans | AVAILABLE |
| brand | `TGFPRO.MARCA` | string | 3,877 populated (116 null) | AVAILABLE |
| reference | `TGFPRO.REFERENCIA` | string | 1,000 populated | AVAILABLE |
| NCM | `TGFPRO.NCM` | string | 3,967 populated | AVAILABLE |
| active | `TGFPRO.ATIVO` | S/N | 3,800 S / 204 N | AVAILABLE |
| product use / sellable candidate | `TGFPRO.USOPROD` | string(1) | 9 observed values (`V`, `2`, `M`, `R`, `C`, `S`, `E`, `3`, `1`), never null; labels for 15 options in the dictionary, `S` and `3` unlisted (F-35, F-36) | AVAILABLE as a raw code to mirror; the sellable rule (candidate `ATIVO='S'` and `USOPROD` in (`V`,`R`), corroborated by price coverage) is NOT decided — NEEDS VALIDATION (§9.36 item 12) |
| weight / features | `TGFPRO.PESOBRUTO`, `CARACTERISTICAS`, `COMPLDESC` | number/string | not measured | NEEDS VALIDATION |
| image | — | — | no image column measured | UNAVAILABLE (P-17 blob store) |
| EAN / barcode | `TGFBAR` | — | only 17 rows | UNAVAILABLE for practical use |
| stock quantity | — | — | out of scope (P-01/P-13) | NOT IN SCOPE |
| cost / margin | — | — | never to external representatives (P-20) | NOT PART OF THIS CONTRACT |

**List price**

| Field | Source | Type | Evidence | Availability |
|---|---|---|---|---|
| priceTableCode | `TGFNTA.CODTAB` | integer | 8 tables, all active; `CODTAB` 7 and 8 have no version (REST 400) | AVAILABLE |
| priceVersion | `TGFTAB.NUTAB` (+ `DTVIGOR`) | integer / date | 12 versions; effective = latest `DTVIGOR ≤ now` per `CODTAB` (F-39); superseded versions stay stored | AVAILABLE — VALIDATED (env) rule |
| unitPrice | `TGFEXC.VLRVENDA` for `(NUTAB, CODPROD)` | number | 6,300 rows; equals REST for the effective version (F-27, F-39); no zero/null row in `NUTAB` 13 (F-42) | AVAILABLE for tables with `TGFEXC` rows |
| derived price | `TGFTAB.PERCENTUAL` on `CODTABORIG` (origin **logical table**) | number | origin effective price × (1 + `PERCENTUAL`/100): 44 of 44 per table on `CODTAB` 2 and 9 (F-41) | AVAILABLE — multiplicative rule VALIDATED (env) on the sample; rounding, chains, origin-version choice NEEDS VALIDATION; the REST price read remains the safe reference |
| price state | absence of a `TGFEXC` row vs explicit `0` | — | REST shows `0` for both (F-42); SQL distinguishes them; 2,183 of 3,800 active products have no row in `NUTAB` 13 | AVAILABLE via SQL only; store "no price" distinct from `0` (§9.33 item 4); UI treatment NEEDS VALIDATION (business) |
| changedAt | `TGFEXC.DHALTREG` / `TGFTAB.DTALTER` | datetime | 51.5% / populated | PARTIAL |
| **transactional order price / taxes / rounding** | — | — | S2 measured list price only; 1,102 of 9,270 `P` and 798 of 4,045 `V` historical items differ from the table price (cause unproven) | UNAVAILABLE (S2.1–S2.4; order pricing belongs to S3) |
| **which table applies to a customer or order** | `TGFPAR.CODTAB` | integer | observed rule on 99.7% of comparable items (F-40); 34 exceptions and null-`CODTAB` customers unexplained | AVAILABLE as the observed table; fallback, exceptions, `TSIPAR.TIPTABPRECOS` = 4 NEEDS VALIDATION (S2.1) |

### 9.36 Remaining S1 gaps and proposed follow-up (not decided)

Status: NEEDS VALIDATION — mapped to existing spikes; owner decisions are proposals only.

1. Whether `DTALTER` / `DHALTREG` change on every kind of update, and their time zone — needs a controlled non-production edit (write capability, S3-side) → S1.2 stays PARTIALLY VALIDATED.
2. Physical deletion of unreferenced masters and any deletion log → S1.3.
3. Root cause of the tail defect and omitted rows in unfiltered REST/`loadRecords` reads, and whether it occurs in production → S1.1.
4. Whether the production integration user may use `DbExplorerSP`, and the production database engine/dialect → S0.2/S1.1; a production check is only possible inside an owner-authorized §8 inspection.
5. Request quota and concurrency → S0.2, S1.5, §5.
6. Price resolution — **refined by the S2 session (§9.37)**: list-price rules for `PERCENTUAL`/`CODTABORIG`, `valor 0`, vigência and the partner table are measured (F-39–F-42). Still open → S2.1/S2.3/S3: fallback for customers with a null `CODTAB`, the 34 historical exceptions, `TSIPAR.TIPTABPRECOS` = 4, derived-price rounding, transactional order price and taxes.
7. Seller scope: **refined** — the Sankhya-side link is measured (`TSIUSU.CODVEND → TGFVEN.CODVEND`, F-33, F-34); what remains is the Sales Force account ↔ `CODVEND` mapping (item 11) and the portfolio rule (`TGFPAR.CODVEND`, business decision open) → access design.
8. Available credit, overdue titles, last purchase; whether `TGFFIN`/`TGFCAB` are mirrored in Phase 0 → S4.3, Q-02.
9. `pagina=0` — **resolved** for the price endpoint (HTTP 400, F-43). Still open: REST time-filter support and contact e-mail location → S1.2.
10. Owner/architect decision on the read mechanism (§9.33) → SNK-1/SNK-2 remain PROPOSED.
11. **Superseded 2026-09-18 by CFG-2** (governed from the Sankhya-side Sales Force configuration; `TSIUSU.CODVEND` not hardcoded). Original proposal, NOT APPROVED — Sales Force account ↔ seller mapping. A Sales Force login is its own account (RF-IAM-1) and is not a Sankhya user. Measured: the Sankhya user table links to sellers (F-33), but 15 of 69 users are unlinked, one seller has 2 users, there is no partner route and no active flag (F-34), and the Sales Force e-mail has no documented relation to any `TSIUSU` column. Option A (draft `RF-IAM-4`): a Sales Force-owned mapping set by an admin, `sales-force user → CODVEND`, validated against the mirrored `TGFVEN` (exists, active); `TSIUSU` is not needed for scope. Option B: derive it from `TSIUSU` by matching e-mail/login — no documented rule and it needs heuristics; not recommended. Owner to decide (the mapping direction, whether one seller may map to several accounts, and how a hierarchy/`CODGER` applies, are undocumented → R35/R36 UNDECIDED, `RF-IAM-4`/`RF-IAM-5` draft).
12. **Superseded 2026-09-18 by CFG-3** (allowed `USOPROD` values are installation configuration; `V`/`R` is not a universal rule). Original proposal, NOT APPROVED — W-14 sellable filter. Candidate rule to confirm with the business: `TGFPRO.ATIVO='S'` and `USOPROD` in (`V` Venda (fabricação própria), `R` Revenda), corroborated by measured price coverage (F-36: 1,604 of the 1,600 priced active products in `CODTAB` 5 are `V`/`R`); to keep configurable until confirmed; `S` (21) and `3` (2) unlisted in the dictionary, and `D` Revenda (por fórmula) is listed but unused. Questions: are `2`/`M`/`C`/`E` never sold; may a product with `USOPROD` outside `V`/`R` appear in an order; is a product without a price in the customer's table hidden or shown "no price" (S2). **S2 measured (F-42):** in `CODTAB` 5 (effective `NUTAB` 13) 1,600 of 3,800 active products have a positive price row, 1,604 of them `V`/`R`; 86 active `V`/`R` products (72 `V`) have no row, and REST reports them as `valor 0` — so a "priced" filter must be computed from `TGFEXC` (or treat REST `0` as "no price"), never from the product flag alone. Owner still to decide the UI treatment of a missing price and the sellable values.

13. Remaining S2 gaps (Sandbox, NEEDS VALIDATION), by impact: **blocks first UI** — none for a read-only catalog priced from `CODTAB` 5 via the partner's table, but customers with a null `CODTAB` (531 active) have no defined table → the UI must show "table not defined" or use an owner-approved default (NOT APPROVED); business meaning of a missing price. **Blocks order creation (S3)** — refined by the S3 test (§9.38): the transactional price of one item equalled the list price (F-46), so the remaining open items are why `VLRUNIT` ≠ table price on ≈ 11–20% of historical items (discount/negotiation, mechanism unproven; discount write path untested), rounding (S2.3, quantity 1 only), taxes before an order exists (S2.4; IPI at insertion is a HYPOTHESIS, F-47), company/TOP/payment/quantity/region dependence, minimum price and maximum discount (S2.1), what selects the table for the 34 exceptions, decoding `TSIPAR.TIPTABPRECOS` = 4. **Can wait** — chains of derived tables, `CODTABFLEX`/`FORMULA`, future-dated versions, alternate-unit rows on a single read, inactive product with a price row.

**Recommended next spike (refined after S3):** S4.3 (credit/overdue) and S0 with the Sankhya partner for the origin-id field and native idempotency (V-11, V-13); then, in a second authorized Sandbox test, the origin-id write, confirmation and cancellation of a confirmed order. See §9.40.

### 9.37 S2 — list-price resolution, measured (Sandbox, read-only)

Session 2026-09-18. Environment: Sandbox only (production untouched). **14 HTTP requests: 2 `/authenticate` + 5 `DbExplorerSP` SQL + 7 REST GET** (budget 15); sequential, no HTTP 429 or expiry; the only non-200 response was the deliberate `pagina=0` (HTTP 400). No write, no raw capture kept in the repository, no credential or token recorded. Results are aggregates and codes only; person-named table labels are not reproduced.

**Measured (each maps to a row F-38–F-43):**

| Question | Result | Fact |
|---|---|---|
| Structure and keys | `TGFNTA(CODTAB)` → `TGFTAB(NUTAB; FK CODTAB, CODTABORIG → TGFNTA)` → `TGFEXC(NUTAB, CODPROD, CODLOCAL, CONTROLE)`; `TGFITE.NUTAB → TGFTAB` | F-38 |
| Table 5 effective version | `NUTAB` 13 (`DTVIGOR` 17/08/2026); `NUTAB` 11 (01/01/2026) superseded but stored; REST page 1 = `NUTAB` 13 on 44/44 (page cannot discriminate v11/v13); full-table proof in F-27 | F-39 |
| Version rule | latest `DTVIGOR ≤ current DB date` per `CODTAB`; 13,000 historical items follow "latest ≤ `DTNEG`"; DB clock UTC−03:00 | F-39 |
| Customer → table | `TGFPAR.CODTAB` = the item's table on 12,991 of 13,000 comparable items; 34 exceptions; null `CODTAB` on 531 active customers; every other candidate column empty | F-40 |
| Derived / `PERCENTUAL` | `CODTAB` 2 = `CODTAB` 3 × 1.5 (44/44 within 0.005); `CODTAB` 9 = `CODTAB` 5 × 2 (44/44 exact); no own `TGFEXC` rows | F-41 |
| Zero / missing | no zero/null row in `NUTAB` 13; 2,183 of 3,800 active products have no row; REST `0` for no-row and explicit-zero alike | F-42 |
| `pagina=0` | HTTP 400, empty body | F-43 |

**Minimum LIST-PRICE contract (Sandbox scope): VALIDATED (env) for the observed rule on the Sandbox sample (LIST PRICE of a price table).** For `(customer, product)` the list price is: (1) `codtab = TGFPAR.CODTAB` of the customer; (2) the effective `NUTAB` = latest `DTVIGOR ≤ now` among `TGFTAB` rows of `codtab`; (3) if that version has `CODTABORIG` + `PERCENTUAL`, take the origin table's effective price × (1 + `PERCENTUAL`/100), else the `TGFEXC.VLRVENDA` of `(NUTAB, CODPROD)`; (4) no `TGFEXC` row → "no price" (REST would show `0`). This is a **description of measured behavior**, not an approved Sales Force rule; scope limits: 8 Sandbox tables, `CODTAB` 5 measured in full, derived tables on 44 products each, unit/alternate-unit and inactive-product behavior partly untested.

**NOT validated (NEEDS VALIDATION):**
- Transactional order price (the price Sankhya assigns to an item of a created document) — **refined by S3 (§9.38, F-46): one created item equalled the list price; the general rule remains NEEDS VALIDATION.** Descriptive only: 1,102 of 9,270 `P` and 798 of 4,045 `V` items have `TGFITE.VLRUNIT` ≠ the `TGFEXC` price of their version; cause unproven (HYPOTHESIS only: discount, later table change or manual edit).
- Fallback table for customers without `CODTAB`; the 34 items using another table (candidates unproven: `TSIPAR` defaults, a non-`TGFPAR` selector); decoding of `TSIPAR.TIPTABPRECOS` = 4 (label "Tabela de Preços por: Única / Região do Vendedor / Região do Par…").
- Rounding (`TGFNTA.DECVENDA` = 0 on all 8 tables; `USADECPREC` has no value), derived-price rounding mode, chains of derived tables, `CODTABFLEX`, `FORMULA`, future-dated versions, `DTALTER` bump semantics on `TGFTAB`, time zone.
- Dependence on company, TOP, payment/negotiation type, region, quantity range, minimum price and maximum discount; taxes (S2.4). Values are Sandbox data and may not reflect the production configuration.

**Implication for W-14 (Product Catalog), NOT APPROVED, for owner/architect:** the catalog price column is READY for a read-only price by the customer's own `CODTAB` (list price only, labeled as list price, never as the order price); PARTIALLY READY overall because of the null-`CODTAB` customers and the missing-price treatment. The mirror needs the version model (F-39, §4) and must store "no price" separately from `0` (§9.33 item 4). Order pricing stays out of the UI until S3 and P-09 (`revisao_preco`) apply.

---

### 9.38 S3 — controlled order creation (Sandbox, exactly one order write)

Session 2026-09-18. Environment: **Sandbox only** (`api.sandbox.sankhya.com.br`; the host was hard-coded and asserted in the scripts, any other host aborted the run). Credentials were read from environment variables at run time, never printed, never written to disk or to this document. Production untouched (§8 unchanged). No raw capture kept in the repository; results are codes and aggregates only. Customer, seller, product and company are referenced by code (`TEST_PARTNER_234`, seller `CODVEND` 5, product `CODPROD` 4186, `CODEMP` 1).

**Governance gate (before the write).** The owner explicitly authorized **one** controlled Sandbox order write with cleanup (owner instruction, precedence 1); SNK-3/U-04 make one real order write in a non-production environment mandatory before the pilot; P-15 permits the Sandbox as the SNK-3 non-production environment. SNK-4 says "no real order write before S0 validation" and `sankhya.md` gates writes on V-11/V-13. **Interpretation (owner to confirm):** these gates bind the *integration* write path (worker/outbox, Sales Force orders); this one manual, owner-authorized spike write in the Sandbox is the validation SNK-3/U-04 require. No raw SQL `INSERT`/`UPDATE`/`DELETE`, no direct table writes, no DDL and no custom-field creation were performed — the only write was the supported service call. Cleanup was allowed to be exactly one attempt per supported mechanism.

**HTTP requests (all against the Sandbox): 25 of the 25 allowed.**

| Kind | Count | Notes |
|---|---|---|
| `/authenticate` | 5 | token expires in 300 s; one token per script run |
| `DbExplorerSP.executeQuery` reads (SELECT only) | 17 | 15 pre-/post-write + 1 cleanup verification + 1 final dictionary recheck |
| Order write (`CACSP.incluirNota`) | **1** | the only order creation — no second order, no deliberate duplicate |
| Cleanup calls | 2 | `CACSP.cancelarNota` ×1, `CACSP.excluirNotas` ×1 |

No HTTP 429, no `Retry-After`, no error status; all 25 answers were HTTP 200. The budget was consumed in full; **no server-side limit was hit**. A gateway `status` "0" was not observed on any call in this session (only the earlier S1 `DbExplorerSP` SQL errors, F-19).

**Pre-write contract (sources and what was checked).** The service shape came from the official documentation (`CACSP.incluirNota`, `INFORMARPRECO`; docs: VALIDATED (docs)), the `TGFCAB`/`TGFITE` dictionary and NOT NULL catalog (70 and 37 NOT NULL columns), and historical TOP 1001 documents. Checked read-only before writing: TOP 1001 is `TIPMOV` P, its current version stamps `DHTIPOPER`; the customer is active with a `CODTAB`; the seller and product are active; payment type 11 is active; `CODEMP` 1 exists; the effective `NUTAB` 13 list price exists for the product; product `DESCMAX` = 12; the local `CODLOCALORIG` 207 and unit `PT` come from the product's historical items. Historical prices for the product are mostly the list price with a separate `PERCDESC` (1 of 20 sampled items carried a lower `VLRUNIT`, 9.50, with `PERCDESC` 0).

**Request shape (sanitized, F-44).** `POST /gateway/v1/mgecom/service.sbr?serviceName=CACSP.incluirNota&outputType=json`, `requestBody.nota.cabecalho` = `NUNOTA` (empty), `CODPARC`, `DTNEG`, `CODTIPOPER`, `CODTIPVENDA`, `CODVEND`, `CODEMP`, `TIPMOV`, `OBSERVACAO` (test marker `SF-S3-TEST-<yyyyMMddHHmm>`); `requestBody.nota.itens` = `INFORMARPRECO` "False" + one `item` (`NUNOTA` empty, `IGNOREDESCPROMOQTD`, `CODPROD`, `QTDNEG`, `CODLOCALORIG`, `CODVOL`); each field value wrapped as `{"$": "<value>"}` **except `INFORMARPRECO`, which is an attribute of `itens` and a plain string (`"INFORMARPRECO": "False"`, never `{"$": "False"}`; L1, official example developer.sankhya.com.br/reference/post_incluimovimentos, VALIDATED (docs))**; `IGNOREDESCPROMOQTD` stays `{"$": "true"}` in each item. Answer: `status` "1", `responseBody.pk.NUNOTA.$` = **2475**, `transactionId`. Dates use `dd/MM/yyyy`.

**Read-back (SQL, ~300 ms after the write; F-45–F-49).**

| Object | Result |
|---|---|
| `TGFCAB` | 1 header; `STATUSNOTA` A, `PENDENTE` S, `TIPMOV` P, TOP 1001, `CODTIPVENDA` 11, `VLRNOTA` 11.60; `DHTIPOPER` 12/08/2026 13:38:57 and `DHTIPVENDA` 10/07/2026 11:35:00 stamped as the current versions; marker lookup in `OBSERVACAO` = 1 row |
| `TGFITE` | 1 item; `VLRUNIT` 10.00 = list price of `NUTAB` 13; item total 10.00 |
| `TGFFIN` | 1 title; `VLRDESDOB` 11.60 = `VLRNOTA`; due 18/09/2026 (= `DTNEG`) |
| `TSILIB` | 0 rows for the header |
| Totals | 11.60 = 10.00 + 1.60; the 1.60 is inferred to be IPI (HYPOTHESIS, F-47) |

**Hypothesis (not a rule):** the difference between this order's totals (with IPI) and the historical F-12 closure without IPI is caused by the TOP 1001 definition change of 12/08/2026 — unproven (HYPOTHESIS).

---

### 9.39 S3 — idempotency, origin-id and retry: findings and input (NOT APPROVED)

**Measured (F-52, dictionary only).** `TGFCAB` has no unique index besides the PK; no candidate origin-id column has an index or uniqueness; nullable custom fields exist (`AD_VDYORIG`, `AD_NUVIDYA` VARCHAR2(100) — capacity for a 36-character UUID; `AD_OFFLINE`, `AD_STATUS`, `AD_OBS`, `AD_OBSINTERNA`, two `AD_` dates); `OBSERVACAO` is free text (4000). **Not measured:** that `incluirNota` writes an `AD_` header value (needs a second order), that a lookup by such a field is fast (it is a full-scan without an index), what values the Vidya Force fields carry, whether any native idempotency exists (V-13; the `transactionId` is not an input of the contract). The marker lookup in `OBSERVACAO` (F-49) proves only that an exact-match read-back works, **not** that `OBSERVACAO` is an acceptable origin-id — SNK-4 allows it only as an owner-authorized emergency fallback (U-05/U-06).

**ARCHITECTURAL DECISION INPUT — NOT APPROVED** (for `architect` / owner; nothing here changes SNK-4):

1. Identifier: the Sales Force order UUID, stable across retries (U-07); an attempt or job id is never used.
2. Field: a dedicated custom `TGFCAB` field agreed with the Sankhya partner (V-11). Options: (a) a new field with a supporting index requested from the partner; (b) reuse `AD_VDYORIG`/`AD_NUVIDYA` (**rejected 2026-09-18 by SNK-5**) — capacity fits, but they appear (HYPOTHESIS, from their names) to belong to the outgoing Vidya Force flow and may collide or be overwritten while both systems run; owner and partner to decide.
3. Outbox state machine (worker): `pending → sending → confirmed (NUNOTA stored) | rejected (permanent) | unknown`. The outcome is `unknown` on any timeout, dropped connection or 5xx after the request left — never `failed`.
4. Before any retry (and on `unknown`): a `SELECT` on the origin-id field (through the same gateway) → found: adopt its `NUNOTA`, do not write; not found and the lookup succeeded: the write may be retried; lookup impossible: stay `unknown` and alert. No matching by customer/date/total (SNK-4).
5. Persist `NUNOTA` from `responseBody.pk.NUNOTA.$` in the same transaction that closes the outbox row; read back header, item count and title count to confirm.
6. Classification (to confirm — the `incluirNota` error format was **not** observed, so this is NEEDS VALIDATION): HTTP 200 + `status` "1" + `NUNOTA` = success; a business/validation answer = permanent, no retry; 403 `GTW3403` = renew token and repeat the *lookup first* (F-31); 5xx/timeout = `unknown`. Never treat HTTP 200 alone as success (F-50).

---

### 9.40 S3 — cleanup, final Sandbox state and blockers

**Cleanup (one attempt per supported mechanism, no loops).** (1) `CACSP.cancelarNota` on NUNOTA 2475: HTTP 200, `status` "1", `totalNotasCanceladas` "0" (F-50); (2) `CACSP.excluirNotas`: HTTP 200, `status` "1", empty body (F-51; format from a third-party SDK — evidence level: third party, worked in the Sandbox); (3) one read-back: `TGFCAB` 0, `TGFITE` 0, `TGFFIN` 0, `TGFCAN` 0 for NUNOTA 2475, 0 headers with the test marker. **Result: DELETED AS EXPECTED. The test order does not remain in the Sandbox.** The sequence proves that cancellation is not the cleanup path for an unconfirmed order and that deletion leaves no cancellation record; this is a non-production, owner-authorized removal and is not a production compensation pattern.

**Contracts recorded (VALIDATED (env), one order):** creation (F-44), pending state (F-45), item price (F-46), totals (F-47), title (F-48), NUNOTA at `responseBody.pk.NUNOTA.$` (F-44), cancel no-op semantics (F-50), delete (F-51).

**Remaining blockers before the order write path (Phase 1):**

| Item | Class |
|---|---|
| Origin-id field: existence/creation, writing it via `incluirNota`, indexing/lookup cost (V-11, S0.4) | **Blocks implementation of the write path** |
| Native idempotency (V-13) — a repeated request was not allowed here | **Blocks implementation of the write path** (SNK-4 D is additive; B alone can proceed once its field is validated) |
| `incluirNota` error/rejection format and mandatory-field errors; minimum set | **Blocks implementation of the write path** (needed to classify permanent vs transient) |
| Confirmation (`confirmarNota`), `TSILIB` releases, invoicing, cancellation of a confirmed order (S3.2–S3.4, S4) | Can wait until order status tracking is designed; a second authorized Sandbox test |
| General transactional price, rounding, discounts, tax simulation (S2.1–S2.4) | Can wait for pricing work; pricing rules are P-09 territory |
| Read mirror in Phase 0 | **Not blocked** by S3 (`roadmap.md` 0.8 is reads only; the write path is gated by V-11/V-13) |
| Owner decisions: confirm the governance interpretation in §9.38; which TOP/company/payment type Sales Force orders use (S0.4); reuse vs new origin-id field; authorize a second Sandbox test if wanted | Owner decision |

**Recommendation (not a decision):** the implementation gate may be opened for Phase 0 scope (no Sankhya writes; read mirror per S1); the order write path stays out of scope until V-11 and V-13 are closed.

---

### 9.41 Owner rulings of 2026-09-18 on the S1–S3 proposals

Recorded in `decisions.md` §3.8. Where this section and an earlier proposal in §9 differ, this section wins. The Sandbox values and candidate rules measured in §9 remain evidence, not application constants.

| Topic (earlier proposal location) | Ruling | Entry |
|---|---|---|
| Account ↔ seller mapping (§9.36 item 11) | Governed from the Sankhya-side Sales Force configuration and mirrored locally; `TSIUSU.CODVEND` is evidence/default, not the universal rule | CFG-2 |
| Sellable `USOPROD` (§9.36 item 12) | Installation configuration; `V`/`R` are candidates only; the catalog consumes `configuration.product.sellableUsageValues` | CFG-3 |
| Customer with `CODTAB` null (§9.37) | No hardcoded fallback; policy is configuration; until configured, null = no resolved price table (table 5 never assumed) | CFG-4 |
| Missing price in the UI (§9.37) | "Sem preço", never R$ 0,00; not orderable by default; visibility/orderability configurable | CFG-5 |
| TOP, company, payment type (§9.38) | Installation configuration from the Sankhya-side model; S3 Sandbox values are test evidence only; do not block Phase 0 | CFG-6 |
| Origin id (§9.39) | Dedicated Sales Force field (proposed name `AD_SFORIGINID`), not created yet; `AD_VDYORIG`/`AD_NUVIDYA` are not reused | SNK-5 |
| Second Sandbox write | Not authorized now; only after the origin-id approach is designed, the configuration contract is clearer and a specific unresolved behavior justifies it | SNK-6 |
| S3 authorization scope | The one-order Sandbox write did not violate SNK-4/V-11/V-13; it is not approval of the user-facing order-write path, which stays disabled | SNK-6 |
| Production authentication attempt (F-02, §9.1, §8) | Historical evidence; not authorization; no further production probe without explicit owner authorization | SNK-6 |
| Spike credentials (§9.1) | Exposed; rotate before runtime use; never stored in the repository | SEC-1 |
| Identifiers in this document | Technical ERP codes allowed; names and legal identifiers sanitized | DOC-1 |
| Product model | Reusable product, one isolated installation per customer; configuration governed from Sankhya | PROD-1, CFG-1 |

### 9.42 `packages/sankhya` read adapter — what is validated and what is not (2026-09-18)

Implementation note for Phase 0 slice 1. No Sankhya environment was contacted; the adapter is exercised only against a mocked HTTP layer and a synthetic fake. Everything below is NEEDS VALIDATION in an owner-authorized non-production environment before the real read path is trusted.

| Item | Status |
|---|---|
| Wire format: OAuth form fields, `X-Token` sent only on `/authenticate`, `Authorization: Bearer` on gateway calls, `DbExplorerSP.executeQuery` request/response envelope (`fieldsMetadata[].name`, `rows`, `burstLimit`, `status`, `statusMessage`) | Taken from public developer documentation and F-01…F-04, F-19, F-31; not re-observed by this work. NEEDS VALIDATION |
| Reads implemented: sellers (TGFVEN), customers (TGFPAR), products (TGFPRO), price-table versions (TGFTAB), list prices (TGFEXC), all with `ORDER BY <full PK>` + `OFFSET/FETCH` (F-23, F-30) and a trailing COUNT check | Column contracts from §9.35; paging from F-23. Live behavior NEEDS VALIDATION |
| Customers filtered by `CLIENTE = 'S'` in a paged read | NEEDS VALIDATION (business meaning of the flag and completeness of the filtered set) |
| `BLOQUEAR` null read as "not blocked"; `BLOQUEAR` semantics | NEEDS VALIDATION |
| `CODVEND = 0` and null seller passed through as recorded, never converted | NEEDS VALIDATION (meaning of 0) |
| Product-group description column and price-table name/active columns | NEEDS VALIDATION; `readProductGroups` and `readPriceTables` throw `NotImplementedError` (query the data dictionary in an authorized environment first) |
| `DTVIGOR` granularity and DB time zone (adapter assumes UTC-03:00 from F-39 and is configurable; date-only read via `TO_CHAR`) | NEEDS VALIDATION |
| Derived tables: `CODTABORIG` and `PERCENTUAL` are per version in the ERP, per table in the domain type; percentage may be negative while the domain decimal is unsigned | NEEDS VALIDATION / modeling question for the architect |
| `readConfiguration()` against Sankhya | NotImplemented (U-10, U-11); only the bootstrap file source (`SF_CONFIG_FILE`) exists |
| `submitOrder` | Type only; both implementations throw `NotImplementedError` (SNK-4, SNK-5, SNK-6, V-11, V-13) |
| Request limits, rate-limit responses, concurrency | Unmeasured (§5); adapter serializes requests |

### 9.43 Worker mirror sync — assumptions and open questions (2026-09-21)

Implementation note for the Phase 0 functional slice (`apps/server/src/sync`). Exercised only against the fake gateway; no Sankhya environment was contacted. Read-only: the sync depends on the gateway read port and cannot reach `submitOrder`.

| Item | Status |
|---|---|
| Strategy: full snapshot + content-hash diff per entity (§9.33); soft deactivation (`deleted_at`) only after a complete read; an empty snapshot over a populated mirror is refused (`empty_snapshot`) | Implemented as designed in §9.33 |
| Deletion detection by absence, for every entity (physical-delete behavior in the ERP, §9.32) | NEEDS VALIDATION |
| Incremental cursor (`DTALTER`) per entity | NEEDS VALIDATION; not used |
| Default schedules: sellers */15, customers */10, products */15, prices */10 (minutes) | PROPOSED until request limits are measured (S0.2); keep scheduled sync off against a live Sandbox until then |
| `blockedRaw` stored as `'true'`/`'false'` (gateway exposes a boolean); the API reads a customer as blocked when the mirror value is `S`, `TRUE` or `1` | NEEDS VALIDATION (S4) |
| Product groups derived from `erp_product` with the fallback label `Grupo {code}`; no product-group table | NEEDS VALIDATION (§9.42: `readProductGroups` is NotImplemented) |
| Live reads of price tables, price-table versions and list prices | NotImplemented in the live adapter (§9.42); in live mode `sync_state` records `failed/not_implemented` and `/ready` is degraded until implemented |
| Time zone and granularity of `DTVIGOR` on price-table versions | NEEDS VALIDATION (§9.42) |

---

### 9.44 TOP semantics / `TGFCAB` usage follow-up — attempted, BLOCKED (2026-09-28)

**Owner authorization (quoted, precedence 1):** "Autorizo leitura SOMENTE-LEITURA no Sandbox Sankhya para confirmar as TOPs. Não faça INSERT. Não faça UPDATE. Não faça DELETE. Não faça DDL. Não altere nenhum dado. Quero somente consultas SELECT." Scope: confirm `TGFTOP` (CODTIPOPER, DESCROPER, TIPMOV, ATIVO, any other relevant column) for TOPs 1000, 1001, 1101, 2209 and any other commercially relevant TOP; then confirm real usage via aggregated, sanitized `TGFCAB` reads (frequency per TOP, TIPMOV, description, example dates) and flag any TOP that should not count as "vendas".

**What was checked before attempting a connection:**

- `env | grep -i sankhya` in the Bash tool shell (this session): no match, and a full listing showed 79 variables total, none Sankhya-related.
- `Get-ChildItem Env: | Where-Object Name -match 'SANKHYA'` in the PowerShell tool shell (this session): no match.
- `Glob deploy/.env*` in the evolution worktree: no files found (existence check only — `.env`/`.env.*` are never read directly, per the hard-deny that applies even on explicit request).
- `packages/sankhya/src/real/token-provider.ts` and `packages/sankhya/src/real/host-guard.ts` confirm the real adapter needs `SANKHYA_BASE_URL`, a host present in `SANKHYA_ALLOWED_HOSTS`, and `SankhyaCredentials` (`clientId`, `clientSecret`, `xToken`) — none of these were present anywhere reachable in this session.
- §9.38 records that the 2026-09-18 S3 session's credentials "were read from environment variables at run time" — i.e. the same mechanism this session looked for, present then and absent now. No other credential source (secrets manager, OS credential store, a file outside the hard-denied `.env*` pattern) is documented anywhere in this repository for Sankhya Sandbox access.

**Result: no `/authenticate` call and no Sandbox request of any kind was attempted this session.** Per §0 rule 1 and the project's hard rule against inventing Sankhya facts, no TOP mapping, no `DESCROPER`/`TIPMOV`/`ATIVO` value and no `TGFCAB` usage frequency is recorded from this session — doing so without a live query would be fabrication. **Every existing fact about TOP 1001 (F-44–F-52, §9.38) and TOP 1101 (F-09, F-13, F-15, F-16, §9.10–§9.21) stands unchanged; TOP 1000 and TOP 2209 remain NOT exercised (§9.26), exactly as before this session.** No new evidence bears on which TOPs represent orçamento, pedido, nota, devolução or bonificação, or on real `TGFCAB` usage frequency per TOP.

**What would unblock this:** the owner (or whoever manages the credential store) supplying `SANKHYA_BASE_URL`, `SANKHYA_ALLOWED_HOSTS` (Sandbox host only), `SANKHYA_CLIENT_ID`, `SANKHYA_CLIENT_SECRET`, `SANKHYA_X_TOKEN` (exact names per `apps/server/src/config/worker-env.ts` and `packages/sankhya/src/factory.ts`) to the execution environment of a future session — directly, the same way `SEED_DEV_PASSWORD` was supplied in the 2026-09-23 web session (`SALES_FORCE_PROGRESS.md`), never via an agent reading `.env`/`.env.*`. Once credentials are available, the original plan stands: read `TGFTOP` for the listed TOPs and any other TOP appearing in real `TGFCAB` traffic, then aggregate `TGFCAB` by TOP/TIPMOV over a bounded, sanitized window (counts and example dates only, no partner/company identifying data), in a new dated subsection following this one's numbering.

### 9.45 Data availability for a domain "document type" concept — code review (2026-09-28, no Sankhya contact)

Second, independent question from the same follow-up: **even with TOP semantics confirmed, can Sales Force's own domain represent "Nota de venda" or "Orçamento de venda" today?** Evidence: F-53 (§2), gathered entirely by reading the evolution worktree (`C:\Dev\sales-force-evolution`) — `packages/db/src/schema/mirror.ts`, `packages/db/src/schema/orders.ts`, `packages/domain/src` — no Sankhya environment involved.

**Finding: no.** `packages/db/src/schema/mirror.ts` mirrors only sellers, customers, products and price tables (`erpSeller`, `erpCustomer`, `erpProduct`, `erpPriceTable`, `erpPriceTableVersion`, `erpListPrice`) — there is no ERP order or invoice history table. `sales_order`/`sales_order_item` (`packages/db/src/schema/orders.ts`) hold exclusively Sales Force's own local drafts, through its own lifecycle (`draft`, `cancelled`, `queued`, `sent`, `rejected`, `unknown` — comments: "Statuses beyond draft/cancelled exist as columns only: nothing sends an order to the ERP in this slice"). No column on either table carries a TOP, `CODTIPOPER`, or any Sankhya document-type value; `externalOriginId`/`erpNumber` exist only as unpopulated placeholders for a future write path gated by SNK-5/SNK-6, not as a read-back of what the ERP later classified the document as. `packages/domain` has no document-type concept at all (0 grep matches). This matches the already-recorded open scope question `roadmap.md` Q-02: whether sales documents (and financial titles, goals/commissions) are mirrored at all is undecided, and today they are simply **not** mirrored.

**Consequence.** A "Tipo do documento" (Nota/Orçamento/Pedido) filter or column in the Sales Force UI can, at most, distinguish the states Sales Force's own domain can actually hold — the `sales_order.status` lifecycle of a *local draft* (draft/queued/sent/rejected/cancelled/unknown) — never the Sankhya-side TOP-driven categories (orçamento vs pedido vs nota vs devolução vs bonificação), because Sales Force stores no record of what TOP an order ultimately used or was converted through, and has no read model of ERP-side documents to look that up in.

**Go/no-go recommendation — ARCHITECTURAL DECISION INPUT, NOT APPROVED (owner/architect):**

- **NO-GO** on implementing a domain "document type" concept (Nota/Orçamento/Pedido de Venda as distinct, Sankhya-meaningful categories) now. Two independent blockers, either one sufficient alone: (1) TOP semantics for this classification were not reconfirmed this session (§9.44 — blocked, not a rejection, just not done); (2) even where TOP semantics are already known (TOP 1001 = pedido, `TIPMOV` P, F-44–F-52), Sales Force has no field or table to store or derive which Sankhya document type an order became, because the ERP order/invoice mirror does not exist and the write path itself is disabled (SNK-6) — there is structurally nothing to classify yet.
- **What backend-engineer can safely do now:** nothing new toward Nota/Orçamento/Pedido distinctions. The only "type"-like thing Sales Force can honestly show today is its own `sales_order.status` (a draft's own lifecycle stage), which must not be labeled or presented as a Sankhya document type — doing so would misrepresent Sales Force's own drafts as if they were confirmed ERP documents.
- **Prerequisites before revisiting this (both currently out of scope/undecided, do not invent either):** (a) a completed TOP-semantics session with live Sandbox credentials (§9.44); (b) an owner/architect decision on `roadmap.md` Q-02 to add an ERP sales-document mirror (a new entity in the Phase 0/Phase 1 mirror entity map, §4) — without it, there is no data source for a "document type" column to read from, however TOP is eventually labeled.

### 9.46 Staging — observed state of the seller directory mirror and auto-provisioning (2026-10-28, owner-run read-only checks)

Source: outputs pasted by the owner on 2026-10-28 (staging VPS, Sandbox only: `SANKHYA_MODE=live` points at the Sandbox, SNK-3 intact). Counts only; no names, ids or secrets recorded. **Observed facts; the idusu ↔ CODUSU formal proof is registered in §9.47.**

| Fact | Observed |
|---|---|
| Switches in the running api | `EXTERNAL_LOGIN_ENABLED=1`, `EXTERNAL_AUTO_PROVISION=1`, `EXTERNAL_IDUSU_IS_CODUSU_VALIDATED=1`, `EXTERNAL_DIRECTORY_MAX_AGE_MINUTES=120` — auto-provisioning is **already ON** (earlier notes saying OFF are obsolete) |
| When the switches were turned on | **Not datable from the repository or from this session** (no VPS access, no compose.env history). Hypothesis only: 2026-10-08 ≈ 15:06Z |
| Mirror content | `erp_directory_user`: 68 users, 54 with `seller_code`; sellers: 83, 61 active |
| Mirror freshness | worker syncing every 15 min; one-shot `sync-once` exit 0 with zero changes |
| Refusal of the test seller | one `external_unmapped` at 2026-10-07T18:09:18Z (auto-provisioning was still off); zero login failures and zero directory refusals in the last 7 days |
| Accounts | 2 `seller` accounts, both external, link source `sankhya_auto` — auto-provisioning worked |
| Latest login (12:01Z) | success, external, role `manager`, `external_user_id` present, 0 seller links, verifier `outcome=verified` (200) |

**Reading.**
- The two auto-provisioned sellers are **empirical evidence** that the decoded login `idusu` equals `TSIUSU.CODUSU` (the mirror maps CODUSU → CODVEND and the links resolved to the right sellers). The **formal proof** ran later the same day and is registered in §9.47 (PROVED).
- The cause of the 07/10 refusal is confirmed as `external_unmapped` (no Force account for that identity while auto-provisioning was off); it has not recurred.
- Still **NEEDS VALIDATION**: the official blocked/inactive column of `TSIUSU` (a user blocked in the ERP is only caught if that field is known; revocation window ≈ mirror interval + 60 s), and refresh/logout/second-login behavior for an auto-provisioned seller.

### 9.47 Staging — PROVED: decoded login `idusu` == `TSIUSU.CODUSU` (2026-10-28)

**Status: PROVED (Sandbox, read-only), 2026-10-28.** Method: `.claude/work/prove-idusu-codusu-vps.sh` run by the owner on the staging VPS (owner-run; the assistant never ran it, no password or Sankhya contact on the assistant side). Two test users log in against the Sandbox verifier (`MobileLoginSP.login`, same call as the application); the `idusu` is decoded exactly like the verifier; then, inside the worker container with the technical credentials (Sandbox only: `SANKHYA_MODE=live`, `SANKHYA_ENVIRONMENT=sandbox`, base host allow-listed), `TSIUSU` is read by that CODUSU with single `SELECT`s and the row's own login column is compared with the login that authenticated. No production contact (SNK-3); no flag, compose.env or data was changed. Output carried codes and YES/NO only; no names, passwords, tokens or e-mails were recorded.

| Check | User A (seller) | User B (negative control) |
|---|---|---|
| decoded `idusu` == `CODUSU` | YES | YES |
| `TSIUSU` row login == authenticated login | YES | n/a |
| `CODVEND` present | YES | NO |
| seller exists and is active (`TGFVEN.ATIVO`) | YES | n/a |
| users sharing that `CODVEND` | 1 | — |
| expected application outcome | auto-provisioned seller | `403 access_not_configured` (no CODVEND, no seller) |

Overall result: **OVERALL PROOF OK**. Verifier live on the Sandbox tenant host; worker live/sandbox.

**Effect.** `EXTERNAL_IDUSU_IS_CODUSU_VALIDATED=1` (already on in staging, see §9.46) now rests on the formal proof, not only on empirical evidence; the earlier risk (flag declared before the proof) is closed. The proof covers two accounts of one Sandbox tenant; it does not replace the production-tenant check at pilot (NEEDS VALIDATION there).

**Real seller login (owner-run, 2026-10-28T12:31:18Z):** `auth.login.success`, external, role `seller`, 1 seller link, session created, verifier status 200 `outcome=verified`. The 12:01Z login in §9.46 was the external manager account, a different account. The 2026-10-07 refusal (`external_unmapped`) was single, with auto-provisioning off at the time; zero failures in the last 7 days. Refresh, logout and second login were not part of the pasted evidence.

**Still NEEDS VALIDATION:** the official blocked/inactive column of `TSIUSU` (checkpoint step 4; the owner will bring it from DBExplorer).

**Note on the local probe.** `.claude/work/sankhya-idusu-proof.mjs` returned `authenticate failed: HTTP 404` when pointed at the tenant host: the human login uses the tenant host (`VERIFIER_SANKHYA_BASE_URL`), while `/authenticate` and `/gateway/v1` use the worker's `SANKHYA_BASE_URL`. The request shape (path, headers, body) was already identical to `packages/sankhya/src/real/token-provider.ts`; only the origin was wrong. The probe now takes that origin from `SANKHYA_BASE_URL` (default: Sandbox API base of §9.1, `api.sandbox.sankhya.com.br`) and refuses any other host, including production `api.sankhya.com.br`. The VPS script remains the proof of record.


### 9.48 SNK-7 implementation — assumptions that are NEEDS VALIDATION (2026-10-30, no Sankhya contact)

The order delivery code (`packages/sankhya/src/write`, `apps/server/src/integration`) was built against fakes and the S3 evidence in 9.38/9.39 only. Nothing below was observed; each item must be proved in the Sandbox under the D-10 written authorization (`docs/implementation/snk-7-dry-run.md`) before any `live` mode:

1. `confirmarNota` request/response shape: unknown. The real adapter's `confirmOrder` deliberately throws NotImplemented (S3) until proved.
2. Error body of a rejected `incluirNota` (field-level messages, codes): unknown; classification keeps unknown errors as non-retryable-by-default except transport/timeout/5xx/429/auth.
3. `IGNOREDESCPROMOQTD` expected value (the payload builder emits `"true"`): unproved.
4. A multi-item `incluirNota` list: only one-item orders were observed (9.38).
5. `PERCDESC` with `INFORMARPRECO` false: the 8 % order B of the D-10 test is the first proof.
6. Columns of TGFITE re-read after the write (D-7 check): the verification compares what the read port returns; the real column list is unconfirmed.
7. `CODLOCALORIG` 209: from the S3 order; owner confirmation pending, kept configurable, never a literal in the builder.
8. The dedicated origin column (SNK-5) does not exist yet in the Sandbox; the owner creates it. `findOrderByOrigin` on that column cannot be exercised before.
9. Source of the Vidya status code (`GETCODSTATUS_VIDYA`) for the ERP status shown in Sales Force (P2): the function body was not obtained. The mapping in `packages/domain` is a reconstruction from the rules the owner stated (including NEGADO overriding FATURADO when `STATUSNFE <> 'A'`) and stays NEEDS VALIDATION until compared with the real function on sample orders.
10. Ambiguity after a timeout on `incluirNota` is resolved only by reading the origin column; a creation without the origin value is never assumed (SNK-4).

### 9.49 Vidya Force configuration inside Sankhya — VALIDATED (env) 2026-10-30 (owner-run DBExplorer reads, read-only)

Source: the project owner; full map in `.claude/work/VIDYA_SANKHYA_CONFIG_MAP_2026-10-30.md`. ALL the 2026-10-30 exports (parameters, dictionary, log AND the Oracle catalogue) came from PRODUCTION Sankhya (corrected by the owner 2026-11-03); only the browser survey is Sandbox. The Sandbox lags production: its `AD_TVDYCFGFRC` has 329 columns against 370 in production, and the first `sync.configuration` against the Sandbox (2026-11-03 10:14 BRT) failed closed with ORA-00904 because Q1 selected `BLOQVENDCLIBLOQ` and `EXIBLIMCRECAR`, which exist only in production. Q1 is now adaptive: it reads the existing columns from `USER_TAB_COLUMNS` and selects only the intersection with the wanted list; the 7 columns that feed applied keys are required (absent = fail closed, `configuration_column_missing`), the other 21 are informational (absent = `column_missing` warning in the report). Second Sandbox fact (2026-11-03 11:04 BRT): in `AD_TVDYFRCSTS` `PERMEDIT/PERMDUPLIC/PERMEXC` are NULL on most of the 8 statuses (e.g. 3, 4, 5 have `PERMEDIT` and `PERMEXC` NULL; -1 DESCONHECIDO has every permission NULL and `DESCRICAO` NULL), so Q7 requires only `CODSTATUS` and `NOME`; NULL permission is read as false, colour is optional. Read key by key, never presume.

1. The Vidya configuration is one row of `AD_TVDYCFGFRC` (`NUCFG = 1`; 370 columns, 88 filled) plus `AD_TVDYFRCSTS` (8 statuses: name, description, hex colour, `PERMEDIT`/`PERMDUPLIC`/`PERMEXC`), `AD_TVDYGRUOP`/`AD_TVDYTOPGRU` (TOP groups, incl. "ORÇAMENTO"), `AD_MOBILIDADE` flags on `TGFTOP`, `TGFTPV`, `TGFNTA`, `TGFPRO`, `TGFLOC`, `TSIEMP`, and `TSIEMP.AD_CODTIPOPERPAD`.
2. `TGFTOP`/`TGFTPV` are versioned by `DHALTER`; the current version is `MAX(DHALTER)` per code.
3. First installation, production: a small set of TOPs enabled (one of them skips confirmation); company 1 enabled with a default TOP; a few dozen negotiation types enabled (including returns); the configuration also carries a default order stock location, default price tables for consultation, a decimal-quantity switch, look-back windows for sales consultation and a financial switch (values kept in the private installation material).
4. `AD_STATUS`/`AD_LIBORD`/`AD_FAROL` are customization of the first installation (not interpreted by Force). TSILIB events seen: 44, 2, 18, 13.
5. Security: `AD_TVDYLOGPED.BASICAUTH` stores Base64 credentials; `AD_TVDYCFGFRC` holds credential columns. The Force configuration queries never name them (test), and no Authorization/token/password is ever persisted by Force.
6. Still NEEDS VALIDATION: the same values in the Sandbox (reported by the first successful sync; the first attempt failed on the missing columns above), meaning of `AD_EXPEDICAO`, names of TSILIB events 2 and 13, the `TSIUSU` block field.

### 9.50 Part 2b — IPI, origin field, expedição and financial — VALIDATED (Sandbox, DBExplorer, owner-run read-only, 2026-11-03)

1. **IPI:** `TGFPRO.CODIPI` points to `TGFIPI`; CODIPI 5 = 3.25 and CODIPI 6 = 9.75 (percent). Force mirrors the rates (`ipiRates`) and shows an estimate only (D-D); the real IPI is Sankhya's and is read back after a write for comparison (`VLRIPI`), never sent.
2. **Origin field:** `TGFCAB.AD_FORCEORIGEM VARCHAR2(100)`, nullable. It is the dedicated field of SNK-5 (`SANKHYA_ORDER_ORIGIN_FIELD=AD_FORCEORIGEM`; only the owner sets it in `compose.env`). No write has been made with it.
3. **Expedição:** `TGFCAB.AD_EXPEDICAO VARCHAR2(10)`, values S/N. In the Vidya production data S appears in most notes. **The business meaning is NEEDS VALIDATION** (owner to confirm). Force sends `N` (D-O) and reads the field back in the SNK-7 test.
4. **Financial (Vidya views):** `TGFFIN` with `RECDESP = 1` (receivable) and `PROVISAO = 'N'`; open = `DHBAIXA` null; overdue = `DTVENC + 1 < SYSDATE`; amounts `VLRDESDOB` (face) and `VLRBAIXA` (paid). `TGFPAR`: `LIMCRED`, `LIMCREDMENSAL`, `BLOQUEAR`, `MOTBLOQ`, `SITUACAO`. No sales block in the first installation. Force reads only and does not block (D-I).
6. **`TGFIPI` rows with a null `PERCENTUAL` exist in the Sandbox (staging `sync-once ipiRates`, 2026-11-04):** the first mirror failed closed on one. Rule (H1): a null rate is stored as 0.00 with `erp_ipi_rate.rate_missing = true`, the page is accepted, the sync log carries one warning with the count and the codes, and the order shows "IPI isento/não informado" (0.00, not partial). A null/non-integer `CODIPI` discards that row only (warning without values); the page completeness check counts discarded rows. Same tolerance on `openTitles` (H2): null `VLRBAIXA` = 0, null `DTVENC`/`VLRDESDOB` = row discarded. Whether a null rate means exempt or untaxed in the ERP is NEEDS VALIDATION (owner); the estimate is 0.00 either way and never presented as a validated rate.
5. **Still NEEDS VALIDATION:** how the Sandbox treats `AD_EXPEDICAO='N'` and `CODPARCTRANSP` on `incluirNota`, and the `VLRIPI` it computes for an item (all in the SNK-7 test, `docs/implementation/snk-7-dry-run.md`, which needs the owner's written "AUTORIZO").

### 9.51 Mirror eligibility criteria (D-V, 2026-11-04) — NEEDS VALIDATION at the first sync

Sankhya is the only source of what is mirrored; the base file holds no code lists (`sales.topAllowlist` and `sales.negotiationTypeExclusions` were removed). Criteria applied by the gateway and reported per sync (counts per criterion, never values):

| Entity | Criterion | Status |
|---|---|---|
| Products | `AD_MOBILIDADE = 'S'` (`products.mobilityFilter`, enforced at the source) plus a price in the resolved table | enforced; the count left out by mobility is reported as `mobility: n` (COUNT with and without the term, J2) in the log, `sync_state.cursor.lastRun.excluded` and the `sync-once` output |
| Customers | `ATIVO = 'S'`, `CLIENTE = 'S'`, `CLASSIFICMS IN ('R')` (`customers.eligibility`) | `'R'` is an initial hypothesis (5,547 resellers in the Sandbox per the owner); validate the value at the first sync |
| Carriers | `TRANSPORTADORA = 'S'` and `ATIVO = 'S'` | `TRANSPORTADORA = 'S' AND CODPARC > 0` in the WHERE; inactive carriers are dropped per row. Reported as `active: n; flag:TRANSPORTADORA: n` (the latter by COUNT subtraction); the fake gateway follows the same rule |

Customers: the rule columns are discovered through `USER_TAB_COLUMNS` (`TABLE_NAME = 'TGFPAR'`); a missing column fails the read closed (`customer_eligibility_column_missing`, naming the column). With a rule the source is read for every partner (`CODPARC > 0`) and the rule is applied per row, so each criterion can be counted; the volume of that read is NEEDS VALIDATION. A customer that stops meeting the rule is absent from the snapshot and is soft-deactivated by the missing-row rule; saved orders keep it. The sync warning reads `customers: left out by eligibility - active: n; flag:CLIENTE: n; column:CLASSIFICMS: n`.

### 9.52 Quote → order conversion and status (J3, 2026-11-04) — NEEDS VALIDATION

- **Status CONVERTIDO EM PEDIDO (code 7).** A document whose TOP is in `sales.quoteTopCodes` that already has a child order in the item-to-item link (F-10, §9.8; read by NUNOTAORIG) is shown as CONVERTIDO EM PEDIDO. This is a deliberate deviation from `GETCODSTATUS_VIDYA`, which has no such status; it takes precedence over invoiced/release/billing and is final for polling. The real adapter does not yet read these facts (`readOrderStatusFacts` is NotImplemented, §9.48 item 9); the domain accepts `convertedToOrder` and the fake gateway can supply it.
- **Conversion call (NOT validated, never called).** Planned: `SelecaoDocumentoSP.faturar` (mgecom) with the quote NUNOTA, destination TOP `sales.orderTopCode`, normal billing of all items, today's date. Built from public documentation only. The outbox action `convert_quote` runs dry_run (records the request) until the owner authorises test #3 (quote C) in the Sandbox.
- **Before calling:** read the item-to-item link by NUNOTAORIG; if a child already exists, only link it (SNK-4: no duplicate write). **After:** re-read the link to get the new NUNOTA, read header/items, and create the linked Force order from Sankhya values; differences in quantity, price or discount are flagged on both documents.

### 9.53 Order release (liberação) read — names VALIDATED, integration-user access pending (owner, 2026-11-10)

- **Names VALIDATED** by the owner in real DBExplorer queries (read-only): `TGFCAB` (`STATUSNOTA`, `AD_STATUS`, `PENDENTE`), `TSILIB` (`TABELA`, `NUCHAVE`, `EVENTO`, `DHLIB`, `REPROVADO`, `VLRLIBERADO`) and `VGFLIBEVE` (`EVENTO`, `DESCRICAO`). Events seen in Vidya production: 44 (required by the TOP, every 1001 order), 2 (product discount), 3 (credit limit), 13 (minimum value of the negotiation type).
- **Rule (owner):** awaiting = a `TSILIB` line with `DHLIB` null and `REPROVADO` not `S`; denied = any line with `REPROVADO = S` OR (`DHLIB` filled AND `VLRLIBERADO = 0`) — the Vidya production function's rule (1 denied in 1,344 orders; normal releases have `VLRLIBERADO` > 0; an unreported amount is not zero); released = lines exist and all have `DHLIB`; no lines = no release state. The releasing user is never read. `STATUSNOTA/AD_STATUS/PENDENTE` are read but not interpreted (billing is a later block).
- **Still NEEDS VALIDATION:** whether the INTEGRATION user can SELECT these tables and the view through `DbExplorerSP.executeQuery`; the owner tests it in the Sandbox after the deploy. Code: `readOrderReleaseFacts` (SELECT only).

### 9.54 Order confirmation (CACSP.confirmarNota) — NEEDS VALIDATION (D-AL, owner, 2026-11-10)

- **Source: UNOFFICIAL.** The community SDK `gabrielnfc/sankhya-sales-sdk` indicates service `CACSP.confirmarNota`, module `mgecom`, body `{ nota: { NUNOTA: { $: "<number>" } } }`. Nothing here was observed in the Sandbox. The response is said to bring warnings and generated releases; one SDK variant treats "already confirmed" as an error, another as idempotent success.
- **Vidya fact (owner):** Vidya confirms the order ~3 s after sending in production; `AD_STATUS` is written by the trigger `INX_TSILIB_STATUS_APROVACAO`, never by the integration.
- **Implemented behind `erp.confirmAfterInclude` (off by default):** `packages/sankhya/src/write/confirmar-nota.ts` reads the answer defensively (success / pending release / already confirmed / refusal with reason) and returns the MASKED response, which the worker logs (`order confirmation answered by the ERP`).
- **To validate in the Sandbox (owner-run, one note, flag on):** the exact request accepted; the response text for a normal confirmation, a pending release, an already confirmed note and a refusal (insufficient stock); whether `STATUSNOTA` becomes `L` and whether release lines (`TSILIB`) appear; whether the integration user is allowed to call it.

### 9.55 Order billing (faturamento) read — columns and tables VALIDATED in the Sandbox 2026-11-10; two rules still pending (D-AN)

- **Validated (owner-run SELECTs, read-only, Sandbox 2026-11-10):** every table and column read by the billing block exists: `TGFCAB` (`DTFATUR`, `STATUSNFE`, `DHPROTOC`, `STATUSNOTA`, `PENDENTE`, `TIPMOV`), `TGFITE` (`PENDENTE`, `QTDENTREGUE`, `QTDNEG`), `TGFVAR` (`NUNOTAORIG`, `NUNOTA`, `QTDATENDIDA`), `TGFCAB_EXC` (`NUNOTA`), `TGFCAN` (`NUNOTA`). NF-e authorized = `STATUSNFE = 'A'` WITH `DHPROTOC` filled (78 of 78 notes); `STATUSNFE 'R'` or null have no protocol. The code requires both.
- **Owner-run production read (SELECT only, 90 days; counts only, no order data):** item cut observed on 2 orders (78 items; 16 fully cut with `QTDENTREGUE = 0` and no `TGFVAR` line for the item, 62 partial with `QTDATENDIDA = QTDENTREGUE`). The header of a cut order is `STATUSNOTA = 'L'`, `PENDENTE = 'N'`, identical to a fully invoiced one: only the items tell (`QTDENTREGUE < QTDNEG` with item `PENDENTE = 'N'`). This matches the implemented rule (cut = `QTDNEG - QTDENTREGUE` when the item is not pending). Order cancellation shows in `TGFCAB_EXC` (81 orders of `TIPMOV 'P'`, 90 days); `TGFCAN` held 58 cancelled notes, all also in `TGFCAB_EXC` and none still in `TGFCAB`. The code reads both tables for notes absent from `TGFCAB`; a missing note alone is never a cancellation.
- **Still NEEDS VALIDATION:** (1) the "cortado" rule on a case created in the Sandbox (the production evidence above is read-only and from the owner, not a Sandbox case); (2) cancellation of an order that was ALREADY invoiced (the sale note is cancelled, the order note stays): the current code shows "Faturado" while the sale note stays `STATUSNOTA = 'L'`, and does not detect the cancelled sale note.
- **Failure handling:** if any billing query of a batch fails, the batch gets no billing facts, the worker logs one warning with the error code(s) and the order count (no order data) and keeps the stored billing state; the release lines are still delivered.


### 9.56 Sandbox x Production comparison (owner-run, read-only, 2026-11-10) — facts VALIDATED by SELECT; behaviours NEEDS VALIDATION

Catalogue and configuration comparison only (no order data, no write, no probe by the Force). Differences that matter before the pilot:

- **`TGFCAB.AD_FORCEORIGEM` exists only in the Sandbox.** It must be created in production before the pilot (field type "Texto padrão", `VARCHAR2(100)`; anyone with Sankhya open must reopen the screen to see it). Until then ERP order submission stays disabled (SNK-4, SNK-5).
- **AD_ columns only in production:** `AD_GERAQTDVOLZERO`, `AD_SEP*`, `AD_QTDFALTA`, `AD_QTDSEP`, `AD_MOTFALTA`. The trigger `INX_TRG_TGFCAB_QTDVOL_ZERO` also exists only in production and was NOT exercised in the Sandbox: its effect on an order created by the Force is NEEDS VALIDATION before the pilot.
- **TOP 1001:** equal in both environments.
- **Negotiation types (`TGFTPV`) differ in mobility:** 1, 17, 59 and 62 only in the Sandbox; 30, 45, 48, 105 and 145 only in production. Test with types present in both: 2 to 6 and 11 to 26.
- **Price tables (`TGFNTA`):** in production only 5 and 6 have mobility S (0, 3, 9 and 13 are N); in the Sandbox 0, 3, 5, 6 and 9 are S and table 13 does not exist. The current `NUTAB` of table 5 is 13 in the Sandbox and 11 in production; prices for products 1453 and 315 are the same in both.
- **Releasers (`TSILIM`):** (obsolete as a source of the release level since 2026-11-25, 9.63) the releasers of events 2, 3, 13 and 44 exist in both environments (users 9 and 11 only in production).
- **`DESCMAX`:** 2.108 active production products have `DESCMAX` null. The behaviour of event 2 (discount limit) with a null `DESCMAX` is NEEDS VALIDATION in the Sandbox.
- **`AGRUPMIN` (block 5, quantity step):** laminates PT 1453 and 1440 have `AGRUPMIN` 0,2 in production and null in the Sandbox; napkins CX 315, 314 and 316 and product 4158 have null. In the Sandbox a laminate therefore tests the unit step (0,01), not 0,2.

### 9.57 Sales goals (metas) in production (owner-run, read-only, 2026-11-11) — facts VALIDATED by SELECT; rules NEEDS VALIDATION

Source for the Home ranking/performance goal (read-only; Sankhya is the single source, no Force-side goal configuration):

- **Goal directive 2 ("Meta de Vendas $")** is present in all 56 configs (`AD_TVDYCFGPFM`); the other directives appear in 2 rows each. **Version 1 uses directive 2 only.**
- **No config has `PERCACRESC`.**
- **11/2026 has no config:** the Home shows "Sem meta cadastrada para este mês" and only the realized value; it never repeats a previous month's goal.
- **TOP mapping (`AD_TVDYPFMTOP`):** Sep/Oct configs have no row; only Jun–Aug have (1101 V + 1201 D in Jun/Jul; 1001 V in Jul/Aug). The default for a config without rows (1101 V minus 1201 D) is a HYPOTHESIS to validate with the Vidya: it must be **configurable**, not hardcoded.
- **More than one config per seller:** CODVEN 67 has 2 configs in 10/2026. When a seller has more than one config in the period, show both, never sum and never pick one.
- **Realized value is NOT defined yet:** the amount column (`VLRNOTA` or other), the status filter and the date column (`DTNEG` x `DTFATUR`) are pending the owner's confirmation. Do not fix them in code until confirmed (open item).

### 9.58 Sales-history mirror reads (stage D, 2026-11-11) — NEEDS VALIDATION in the Sandbox after deploy

Two new READ-ONLY query shapes in `packages/sankhya` (same `DbExplorerSP.executeQuery` path, ordered paging, no new service, no new table beyond `TGFCAB` / `TGFITE`); implemented against the fake and a mocked HTTP layer only, **never executed against Sankhya**:

- **Monthly:** `TGFCAB` grouped by `CODPARC`, `NVL(CODVEND, 0)`, `TO_CHAR(<date>, 'YYYY-MM')`, `CODTIPOPER` with `COUNT(*)` and `SUM(VLRNOTA)`.
- **Customer x product:** `TGFITE I INNER JOIN TGFCAB C ON C.NUNOTA = I.NUNOTA` grouped by `CODPARC`, `CODPROD`, `CODTIPOPER` with `COUNT(DISTINCT NUNOTA)`, `SUM(QTDNEG)`, `SUM(NVL(VLRTOT,0) - NVL(VLRDESC,0))`, `MAX(<date>)`.
- Filters (all configuration, validated before reaching SQL): `STATUSNOTA IN (...)`, `CODTIPOPER IN (...)`, `<date> >= TO_DATE('<since>', 'YYYY-MM-DD')`, `CODPARC > 0`. No cost, margin, commission, name or tax-id column is selected.

To validate (do not treat any of this as fact until then):

1. The two aggregate statements run for the integration user (read access to `TGFCAB` and `TGFITE`; `CODTIPOPER`, `DTNEG`, `DTFATUR`, `VLRNOTA`, `VLRTOT`, `VLRDESC`, `QTDNEG` as SQL columns), with `GROUP BY` plus `OFFSET ... FETCH` ordering by the select aliases, and the `COUNT(*)` over a grouped sub-select, in the Oracle dialect (F-19). Observe volume and duration per window (12 months) before any production use.
2. **Which date field the Vidya uses** (`DTNEG` x `DTFATUR`) and **which status set** counts as a valid sale (`STATUSNOTA = 'L'` is the working default, owner to confirm); which TOPs are sales and which are returns (1101 / 1201 are the hypothesis of 9.57, configurable).
3. Whether `VLRNOTA` (includes IPI, F-13) or the item-net value is the amount the business means by "sold"; the mirror carries both shapes and does not decide.
4. Whether notes of other `TIPMOV` / cancelled notes can appear under the chosen TOPs and statuses (cancelled notes are absent from `TGFCAB`, 9.55).

### 9.59 `AD_MOBILIDADE` and "product by price" (owner rulings 2026-11-13) — implemented against the fake only; NEEDS VALIDATION in the Sandbox

Rules decided by the owner (not Sankhya facts), implemented on the server and **never executed against Sankhya**:

- **`AD_MOBILIDADE` must be filled in production** for TOPs (`TGFTOP`), negotiation types (`TGFTPV`) and products (`TGFPRO`): a Sales Force screen shows an item only with `'S'`; `'N'` or empty (null) hides it. The latest version (highest `DHALTER`) of a TOP / negotiation type wins. If the IT team leaves the field empty everywhere, the catalog is empty by design, so the guard below keeps the previous data instead of emptying the mobile base.
- **Read on every on-demand sync** (configuration facts Q3 / Q5 now return the flag and the latest version only; the filtering is done by the overlay, so hidden counts exist). A product that loses mobility is simply absent from the mobility-filtered product read and becomes a soft-deleted mirror row.
- **Anti-empty-catalog guard** (pure domain rule `evaluateMobilityGuard`; owner ruling 2026-11-25 replaced the 90% limit): only when the result would be ZERO products / TOPs / negotiation types, the previous base is KEPT (products: no soft delete; TOPs and negotiation types: previous configuration, or the base file), a warning is raised and the counts and the warning go to the server log only, never to the screen (owner ruling 2026-11-25).
- **Draft that lost mobility** (or whose price stopped being above zero): `GET /orders/:id` carries `sendBlocks`, and submission is refused with `validation_failed` (HTTP 400) and the reason "Produto sem mobilidade" / "Produto sem preço"; the draft is never changed. The same check runs when a draft is created or edited. A product removed from the mirror for ANY reason (including leaving the ERP) reads as "Produto sem mobilidade".
- **Product by price:** a product is listed and accepted only with `ATIVO = 'S'`, `AD_MOBILIDADE = 'S'` and a list price above zero in the order customer's table (the customer's `CODTAB`; if null, the configured fallback table; a catalog without a customer uses the configured reference table), always from the effective (current) table version. The expected tables of the first installation are a few specific codes, but they remain configuration (`pricing.fallbackTableCode`, `pricing.catalogReferenceTableCode`); the installation files currently hold 0/null and must be set by the owner. The "Preço" filter was removed from `GET /products`; `productWithoutPrice` is now constantly false (legacy keys ignored).

NEEDS VALIDATION (do not treat as fact):

1. That `TGFTOP`, `TGFTPV` and `TGFPRO` have `AD_MOBILIDADE` populated in production with `'S'` / `'N'` and no other value, and that the expected result is a product count reduced to the visible ones (counts reported by the owner, omitted here; the demo fixture does not reproduce them).
2. **`TGFLOC`, `TGFNAT`, `TGFNTA` and `TSIEMP` without mobility** (where a company, natural-operation or location default would point to a hidden item): no read of these tables is documented, so NO check is implemented. The only where-used message today is a hidden company default TOP ("Avise o TI"). The where-used list for the other tables needs the validated columns first.
3. Whether other `AD_MOBILIDADE` values than `'S'` / `'N'` exist; today anything but `'S'` hides the item.

### 9.60 Order stage following Sankhya (owner survey 2026-11-23, production, 90 days) — rule from the owner; Sandbox access NEEDS VALIDATION

Source: owner-run read-only survey of production orders of the last 90 days (no contact from this repository). Rule: an order does not change TOP until invoiced (born TOP 1001 and variants; the sale note 1101 and variants appears at invoicing; TOP 1000 = quotation). `AD_STATUS`, `AD_FAROL` and `AD_EXPEDICAO` are NOT used.

Stage derivation (`packages/domain/src/order-stage.ts`, facts read by `SankhyaOrderReadPort.readOrderStageFacts`, SELECT only), first match wins:

1. TGFVAR link exists (`NUNOTAORIG` = order `NUNOTA`) -> Faturado.
2. `NVL(ORDEMCARGA,0) > 0` (TGFCAB) -> No faturamento.
3. Pending TSILIB line (`DHLIB` null, `TABELA='TGFCAB'`, `NUCHAVE=NUNOTA`) with event 44 at `SEQCASCATA=1` or event 2 -> Em revisão (sector Pedidos).
4. Any other pending TSILIB line (event 44 level 2, 3, 13, ...) -> Conferência financeira (sector Financeiro).
5. `STATUSNOTA='L'` -> Na expedição.
6. Otherwise -> Recebido no Sankhya.

Events (survey): 44 = cascade release (level 1 Pedidos = order review, level 2 Financeiro = financial check); single events 2 (Pedidos), 3 (Financeiro), 13 (Pedidos e Financeiro). Review events and sector labels are installation configuration (`erp.orderStage`); defaults are the survey values.

Column names `SEQCASCATA`, `ORDEMCARGA` and `NUMNOTA` come from the survey / standard layout and have NOT been read through the worker's service in the Sandbox. TGFCAB `STATUSNOTA`/`PENDENTE`, TSILIB `EVENTO`/`DHLIB`/`REPROVADO` and TGFVAR `NUNOTAORIG`/`NUNOTA` are validated in 9.53 and 9.55.

NEEDS VALIDATION (not invented, nothing built on them):

- (a) How a denied/rejected release looks (TSILIB `REPROVADO`?) and how the seller sees an order "barrado". No stage modeled.
- (b) How a cancelled/excluded note appears in Sankhya. No "cancelled" stage built; a note not found keeps its last known stage.
- (c) That TSILIB, TGFVAR and TGFCAB `SEQCASCATA`/`ORDEMCARGA`/`NUMNOTA` are readable through the service and user the worker uses in the Sandbox (the read throws on any failed query; nothing is guessed).
- (d) Names of events 2, 3, 13 and 44 (VGFLIBEVE). Labels shown are sector-based, not event names.
- (e) Final sector label of a sale note passing through event 44 again after invoicing.
- (f) A quotation converted to an order is not linked to its original quotation.

### 9.61 Release queue "Aguardando liberação" (owner decision 2026-11-23) — TSILIB columns; Sandbox access NEEDS VALIDATION

The Force only SHOWS who must release what; the release is done in Sankhya and the Force never writes it. Same SELECT-only read as 9.60 (`readOrderStageFacts`), nothing new about the customer.

Columns used (TSILIB, `TABELA='TGFCAB'`, `NUCHAVE`=NUNOTA, `DHLIB` null):

| Column | Use | Status |
|---|---|---|
| `EVENTO`, `DHLIB` | event and "pending" filter | VALIDATED (9.53) |
| `SEQCASCATA` | cascade level of event 44 | survey / standard layout, NEEDS VALIDATION (9.60 c) |
| `CODUSULIB` | releaser the line is assigned to | named by the owner, NOT validated: read in a SEPARATE soft query; if the ERP refuses it the stage still works, lines show no releaser and `assigneeReadErrorCode` is logged |
| `DHSOLICIT` (request time) | "waiting since" | NOT read: not validated. The queue uses the order time (`order_time`) until validated; the table already has a nullable `requested_at` and the API field `waitingSinceSource` flips to `sankhya_request` |

NEEDS VALIDATION (nothing built on a guess): (a) `CODUSULIB` and the request-time column exist and are readable by the worker user; (b) whether `CODUSULIB` is filled for cascade lines not yet assigned, and whether a null means "any user of the sector"; (c) the user name for a `CODUSULIB` (no TSIUSU name is mirrored; only the code is shown); (d) whether event 13 is truly "Pedidos e Financeiro" (proposal: shown in both sectors, `erp.orderStage.bothSectorsEvents`); (e) whether a Sankhya screen URL can open a note by NUNOTA (no deep link is documented anywhere in this repository: none is built, the row shows NUNOTA to search).

### 9.62 Product discount ceiling `TGFPRO.DESCMAX` (owner Sandbox SELECT, 2026-11-23) — column VALIDATED; semantics NEEDS VALIDATION

Owner facts (Sandbox, SELECT): the discount limit lives in `TGFPRO.DESCMAX` (percent). Products 4158, 4159, 1439, 1437 and 3590 have `DESCMAX = 12`. Many active products have `DESCMAX` null (no limit registered); registered values range from 2 to 100.

- Read by the product mirror (`PRODUCT_SPEC`, SELECT only, worker) as `maxDiscountPercent`; null/blank = no limit registered (field absent). A value outside 0..100 is treated as "no limit registered" (the product is kept). The meaning of 0 is NOT validated: carried as "0".
- `TGFPRO.DESCMAXFLEX` exists; its meaning is UNKNOWN. NEEDS VALIDATION: it is NOT selected, mirrored or used anywhere (a test asserts it is absent from the query).
- NEEDS VALIDATION (owner): whether a null `DESCMAX` means "no discount allowed" or "no limit" (Force treats it as no limit, no warning); whether the limit applies to the list-price base the Force uses; whether `DESCMAX` is the only ceiling the TOP release (TSILIB) checks. Nothing in Force blocks or changes order state because of it: the field is informational for the clients (docs/implementation/product-discount-ceiling.md).

### 9.63 Release level = `TSILIB.SEQCASCATA` (owner decision 2026-11-25) — INFORMED BY THE OWNER from a production read, not validated by us

Source: the owner, 2026-11-25, stating a read-only look at production: every order has `TSILIB` lines with `EVENTO = 44` at `SEQCASCATA` 1 and then 2 (sometimes 3; 0 only on old orders). Recorded as informed, never as our own validation; no Sankhya contact was made for this entry (fixtures and the fake gateway only).

Rule adopted (domain `awaitedReleaseLevel`, `packages/domain/src/release-level.ts`): pending line = `EVENTO = 44` and `DHLIB` null; the order awaits the LOWEST `SEQCASCATA` still without `DHLIB`; clients show "Nível N". `REPROVADO = 'S'` is "Barrado" (stage, unchanged, 2026-11-24). An order with NO `TSILIB` line is "Ainda não confirmado no Sankhya" (normal state, not an error). It holds for any TOP, not only 1001. `TSILIM` and `erp.releaseQueue.sectorUsers` do NOT define the level. The Force writes no release.

Read: the stage read (`readOrderStageFacts`) replaced its `SELECT DISTINCT NUCHAVE ... REPROVADO = 'S'` by one SELECT of every line of the note (`NUCHAVE, EVENTO, SEQCASCATA, DHLIB, REPROVADO`), all columns already named in 9.53/9.60/9.61; one query per batch as before. Access of the integration user to `SEQCASCATA` in the Sandbox remains NEEDS VALIDATION (9.61). Open for the owner: the meaning of level 0 on old orders (shown as "Nível 0"), and which sector holds level 3.

### 9.64 Customer edit `updatePartner` (D-AP; owner approval 2026-11-25, Sandbox only) — implemented against the fake; wire NEEDS VALIDATION (roteiro T5)

Source: owner approval of the port and of the T1-T9 script, Sandbox (`<company>-teste`) only; production is never touched. No Sankhya contact was made for this entry (code, fake gateway and sanitized fixtures only).

**What exists (code):** `SankhyaPartnerWritePort.updatePartner` and `readPartnerEditableFields` (`packages/sankhya/src/write/partner-contract.ts`), real adapter in `real/real-gateway.ts`, fake in `fake/fake-partner-book.ts`. Same closed switch as creation (`SANKHYA_CUSTOMER_WRITE_ENABLED`: staging + live + Sandbox host in the code allow-list). Only `phone`, `email`, `notes` are mapped; `contacts` and `addresses` are refused by name before any call.

**Validated (by reading code and tests, not by Sankhya):** the request is built by `buildPartnerEditRequestText` (allow-list, column lengths checked locally, `LIMCRED`/`CODPARC`/Vidya columns never sent). The worker is SNK-4-safe for edits by REREAD: an edit is a state write, so before sending it reads `TELEFONE, EMAIL, OBSERVACOES`; when the ERP already holds the asked values nothing is written, after a lost answer the same reread decides, and after the write the columns are read again and must match (otherwise parked for a person).

**NOT validated (NEEDS VALIDATION, answered only by running T5 in the Sandbox):**

1. That `CRUDServiceProvider.saveRecord` on entity `Parceiro` with the key `CODPARC` UPDATES an existing partner (instead of failing or creating one) with this body. Origin: documentation, not tested.
2. That the column `OBSERVACOES` exists on `TGFPAR` in the Sandbox with the length used locally (not in the spike report; a missing column surfaces as an ERP error, never a guess). `TELEFONE` and `EMAIL` have the same status as in creation (S5).
3. Whether clearing a value (`null` sent as an empty string) is stored as NULL or as empty text; the reread treats an empty value as `null`.
4. Whether the integration user may UPDATE `TGFPAR` columns and read `OBSERVACOES` by `DBExplorer.executeQuery`.
5. Contacts and addresses: no mapping (S5.2); the Force refuses them with 409 `customer_edit_field_not_supported`.

Roteiro and the SQL to prove each step: `docs/implementation/customer-sandbox-runbook.md`. Parity and consumption contract: `docs/implementation/customer-create-edit.md`.

### 9.66 BLOB transport of `TSIUSU.FOTO` (VALIDATED 2026-11-25, Sandbox, user 0: session upload + file reference)

Owner SELECT after the first write: `TSIUSU.FOTO` of CODUSU 0 held 35,040 bytes that were the base64 TEXT of the JPEG (starts `/9j/2wBDAAQDAwMD`), not the image bytes; Sankhya showed the silhouette. Cause: `profile-photo-wire.ts` sent `localFields.FOTO.$` as base64 and the ERP stored the string as is. Variant 1 (hex string in the same JSON, 2026-11-25): FAILED, stored as text (51,568 bytes starting 464644384646…). Variant 2 (2026-11-25, from the Sankhya community post "Dica: salvando imagens e arquivos no banco", not official documentation): `POST /gateway/v1/mge/sessionUpload.mge?sessionkey=Usuario_FOTO&fitem=S&salvar=S&useCache=N`, multipart/form-data, one file part named `arquivo`, then `saveRecord` with `FOTO = "$file.session.key{Usuario_FOTO}"`; the upload response body is undocumented; **Result (owner SELECT, 2026-11-25, after the worker probe): VALIDATED. `TSIUSU.FOTO` of CODUSU 0 = 323 bytes, header `FFD8FF` (real JPEG); the OAuth gateway keeps the session slot between the two calls.** It is the only photo write path (outbox -> worker -> `writeUserPhoto`); the base64 and hex variants were removed from the code. Acceptance by owner SELECT: the column starts `FFD8FF` (JPEG) and its length equals the JPEG size. Probe: `node dist/cli/photo-write-probe.js` in the worker container (Sandbox, CODUSU 0). If it fails: variant 3 `DatasetSP.save` on `TSIUSU`. Automated guard: `packages/sankhya/test/profile-photo-write.test.ts` asserts that the JSON carries only the file reference and the multipart upload carries the raw image bytes (header `FFD8FF`), never base64 or hex text. Sandbox, user 0 only.

### 9.65 Names of the CLASSIFICMS options (VALIDATED by the owner in the Sandbox, 2026-11-25)

The customer form needs the label of each ICMS classification (C, I, P, R, T, X; R default, owner B6). No validated source of the NAMES exists in this document or in `packages/sankhya`. Proposed read-only check, to run by the integration engineer in the Sandbox only: the Sankhya field dictionary, `SELECT O.VALOR, O.OPCAO FROM TDDOPC O JOIN TDDCAM C ON C.NUCAMPO = O.NUCAMPO WHERE C.NOMETAB = 'TGFPAR' AND C.NOMECAMPO = 'CLASSIFICMS' ORDER BY O.ORDEM` (table and column names of the dictionary NOT validated here). Until validated, the server exposes no label list and clients show the code as typed by the owner (B6).

**Validated (owner read of the Sandbox field dictionary, 2026-11-25):** C = Consumidor Final Não Contribuinte; I = Isento de ICMS; P = Produtor Rural; R = Revendedor; T = Usar a da TOP; X = Consumidor Final Contribuinte. The list lives in `ICMS_CLASSIFICATION_LABELS` (`packages/contracts`), used by site and app; the value sent stays the letter, R is the default.

### 9.67 Sondagem de alteração de pedido existente (Sandbox, 2026-11-27) — VALIDATED (Sandbox); desfecho: nenhum caminho seguro

Sonda única autorizada pelo dono (SNK-6 respeitado: escrita real só no Sandbox). Pedido de teste NUNOTA 2514, cliente 6001, produto 4158, TOP 1001, empresa 1, pagamento 11, origem `AD_FORCEORIGEM = 'f2probe-alter-0001'`; apagado ao final via `excluirNotas`.

- `CACSP.alterarItens`: não documentado e não testado.
- `CACSP.incluirAlterarItemNota` (nota `NUNOTA` string simples; item `NUNOTA {"$":"2514"}`, `SEQUENCIA {"$":"1"}`): altera `QTDNEG` e `VLRUNIT` no mesmo NUNOTA sem duplicar, mas NÃO recalcula `VLRTOT`, `VLRNOTA`, IPI nem `TGFFIN` e não cria `TSILIB`. Recusa item novo: `Item Nota/Pedido nao existe: PK[2514,2]`.
- `DatasetSP.save` em `TGFITE`: mesmo comportamento; sem PK insere linha com `VLRTOT` 0.
- `CACSP.excluirItemNota`: remove o item sem recalcular.
- `DatasetSP.save` em `TGFCAB`: não testado.
- Erro = HTTP 200 com `status` '0' + `statusMessage` em texto (classe validation).
- Repetir a mesma alteração dá o mesmo resultado (mas o pedido fica inconsistente).
- Origin-id na alteração: NÃO testado (NEEDS VALIDATION).
- Falta um serviço de recálculo de totais/financeiro (pedir ao suporte Sankhya: NEEDS VALIDATION).
- Alternativa validada: excluir o pedido não confirmado (F-51) e recriar com `incluirNota` (novo NUNOTA).

### 9.69 Editar pedido = excluir e recriar (EDIT-1, 2026-11-27) — IMPLEMENTADO, PROVA PENDENTE

Implementado (código, testes com gateway fake; nada rodou contra o Sandbox ainda): leitura de elegibilidade ao vivo (`readOrderEditFacts`: TGFCAB `STATUSNOTA`/`ORDEMCARGA`, existência de `TSILIB`, vínculo `TGFVAR`, título definitivo em `TGFFIN`) e exclusão (`deleteOrder` = `CACSP.excluirNotas`, F-51, corpo `{"notas":{"nota":[{"NUNOTA":"<texto>"}]}}`). Não usa `alterarItens`, `incluirAlterarItemNota`, `DatasetSP.save` em itens nem `cancelarNota` (§9.67).

- Estado ANTES (SELECT somente leitura, Sandbox, 2026-11-27): NUNOTA 2512 e 2513 com `STATUSNOTA` A, `PENDENTE` S, sem `TGFVAR`, sem `ORDEMCARGA`, sem `TSILIB`. 2512: `VLRNOTA` de valor fictício, 5 itens, um título provisório (`PROVISAO` S, sem baixa). 2513 (cliente 6004): item 4158, qtd 50, `VLRUNIT` 0, `VLRNOTA` 0, sem título. Ambos elegíveis.
- Origem: o pedido recriado reutiliza o mesmo `AD_FORCEORIGEM`; o worker só apaga se a origem localizar exatamente o NUNOTA antigo (2512/2513 precisam ter `AD_FORCEORIGEM` = id do pedido; senão a edição é recusada, sem apagar).
- NEEDS VALIDATION: (a) que `excluirNotas` e `incluirNota` pelo caminho do worker deixam a nota nova com preço não zero e total igual; (b) interpretação de "financeiro definitivo" (título com `PROVISAO` diferente de S ou `DHBAIXA` preenchida); (c) comportamento de `excluirNotas` sobre nota com `TSILIB`/vínculo: a elegibilidade as recusa antes, então o serviço nunca é chamado nesses casos.
- Nota ausente na 1ª tentativa (já excluída por tentativa anterior do mesmo comando) é tratada como retomada com a origem conferida (SNK-4): nunca exclui duas vezes e só recria depois de a origem estar livre.
- Prova real: CLI `node dist/cli/order-edit-proof.js [--apply] <NUNOTA>...` (uma tentativa por pedido, SNK-6), roda no container da API (papel que enfileira) com `--apply`, `SF_DEPLOY_ENVIRONMENT=staging` e `SF_ERP_ENVIRONMENT=sandbox`; audita `order.edit_requested` com ator `cli` e o operador.

### 9.68 Fatos do Sandbox para configuração própria, metas e positivação (VALIDATED, Sandbox, 2026-11-27)

- `TGFPAR.TIPGERBOLCENT` CHAR(1) anulável: NULL in most rows, 'I' and 'A' in a few.
- `TGFBAR`: 17 linhas, `CODBARRA` com 13 dígitos.
- `TGFMET`: poucas linhas, todas `CODVEND` 0, `CODMETA` 3, `CODPROD` > 0; não há meta de vendedor nem linha geral.
- `AD_FORCECFG` (`ID` NUMBER(10) NOT NULL, `DIASSEMSYNC`, `CODTABPADRAO`) e `AD_FORCELIMDESC` (`ID`, `SEQ` NOT NULL, `CODVEND`, `CODGRUPOPROD`, `CODPROD`, `DESCMAX` FLOAT) existem, vazias e agora sem uso (CFG-9).
- `TGFVEN.DESCMAX`: sem valor nos 83 vendedores. `TGFPRO.DESCMAX`: com valor em parte dos produtos (2 a 100).
- `TSICEP`: PK composta, com CEPs repetidos.
- `TGFTOP.AD_MOBILIDADE = 'S'` só em 1000, 1001, 1051 e 2209 (todas `TIPMOV` P, ativas); as 47 TOPs V não têm mobilidade.
- Pedidos dessas TOPs têm nota filha em `TGFVAR` (`NUNOTAORIG` -> `NUNOTA`); filhas faturadas nas TOPs 1101, 1151, 1156 e 1951 (contagens omitidas).
- `TGFCAB.CANCELADO` é sempre nulo nas notas V.
- `CODTAB` nulo nos clientes de teste, contra 5 nos clientes ativos.

### 9.70 Cadastro do cliente para o PDF do pedido (VALIDATED, Sandbox, SELECT, 2026-11-27)

Leitura SELECT-only de `TGFPAR` (CLIENTE = 'S' e CODPARC > 0), sem dados pessoais aqui, só contagens e nomes de coluna.
- Colunas que EXISTEM em `TGFPAR`: `EMAIL` VARCHAR2(80) (quase nunca preenchida), `TELEFONE` VARCHAR2(13) (quase sempre preenchida), `FAX` VARCHAR2(13) (pouco usada), `COMPLEMENTO` VARCHAR2(30), `CEP` VARCHAR2(8) (preenchida; a maioria com 8 dígitos, alguns com 7 ou menos), `CODEND`, `NUMEND` VARCHAR2(6), `CODBAI` (preenchido em parte dos clientes), `CODCID`.
- Resolução: `CODCID` -> `TSICID.NOMECID` e `TSICID.UF` (numérico) -> `TSIUFS.UF` (sigla); `CODEND` -> `TSIEND` (`NOMEEND`, `TIPO`); `CODBAI` -> `TSIBAI.NOMEBAI`. Em todos os clientes, os vínculos de cidade, UF, rua e bairro resolvem (junção sem órfão, `0` = "SEM").
- NÃO EXISTEM em `TGFPAR`: `CELULAR`, `TELEFONE2` e `CODTRANSP` (ORA-00904). Nenhuma coluna de celular foi encontrada (os nomes `TIMTELEFONE01/02` são do módulo de integração TIM, não validados como celular). Celular fica nulo.
- Transportadora padrão: o parceiro tem `TRANSPORTADORA` (flag) e `TGFCPL.CODPARCTRANSP` (complemento do parceiro; poucas linhas, todas 0). Nenhum valor real: o destino (se aponta a parceiro `TRANSPORTADORA = 'S'`) e o significado de 0 = nenhuma NÃO puderam ser validados. NEEDS VALIDATION; `defaultCarrierCode` fica nulo e não é lido.
- Efeito: o espelho passa a ler `TELEFONE`, `EMAIL`, `CEP`, `NUMEND`, `COMPLEMENTO` e os nomes de rua, bairro, cidade e UF; o espelho antes só os recebia por edição local. Cliente criado ou editado no Force usa o que foi gravado no ERP (mesma leitura).

### 9.71 Prova de "Transformar em pedido" (orçamento já enviado), Sandbox, 2026-11-30 — RECUSADA PELA REGRA, conversão NÃO provada

Método: CLI `order-convert-proof` (`apps/server/src/cli/order-convert-proof.ts`, staging, ator = conta de vendedor real, sem HTTP, sem contornar autenticação), SELECT somente leitura no Sandbox pelo worker. Uma nota de teste criada: NUNOTA 2521.

- Criar e enviar: orçamento TOP 1000, itens 3050 e 3051 (qtd 1), negociação válida. Enviado ao Sandbox: NUNOTA 2521.
- Estado ANTES (SELECT): TGFCAB 2521, `CODTIPOPER` 1000, `STATUSNOTA` **L**, `VLRNOTA` 110.00, `AD_FORCEORIGEM` = id do pedido; TGFITE: 3050 e 3051, `QTDNEG` 1, `VLRUNIT` 50.00, `VLRTOT` 50.00 cada. VALIDATED: as 2 notas Force de TOP 1000 observadas (2518, 2521) estão com `STATUSNOTA` L. NEEDS VALIDATION se L é confirmação automática da TOP ou ação do envio.
- Convert para 1001, 1051 e 2209 (`convertQuote` -> `edit_order`): em todos o worker recusou ANTES de apagar, `integration_outbox` `rejected`, classe **validation** (recusa de negócio permanente, sem retry), mensagem exata `confirmed: A nota já foi confirmada no Sankhya.` (regra `evaluateOrderEdit`: `STATUSNOTA` = L). Depois: o NUNOTA 2521 continua existindo, TOP 1000, `STATUSNOTA` L, `VLRNOTA` 110.00, uma única nota por origem; o pedido volta a `sent`. A recusa não depende da TOP alvo (acontece na leitura da nota antiga); 1051 (resposta `version_conflict` por corrida de 3 execuções simultâneas minhas, sem efeito) e 2209 deram o mesmo resultado; 1001 também.
- Idempotência (VALIDATED): repetir o mesmo `clientRequestId` não cria segundo comando (2 `edit_order` no pedido, um por chave distinta usada, contagem inalterada na repetição) nem segunda nota (SELECT por origem: 1 linha); a resposta é o estado atual.
- Recusa de quem já é pedido (VALIDATED): convert de pedido TOP 1001 já enviado (NUNOTA 2520) para 2209 = `conflict`, `reason: not_a_quotation` (HTTP 409 pelo contrato), sem nenhum efeito.
- NEEDS VALIDATION: nova TOP, mesmos itens/valores e remoção do NUNOTA antigo NUNCA foram observados, porque o orçamento TOP 1000 já nasce confirmado (L) no Sandbox e Editar/Transformar só aceita nota `A`. Decisão do dono necessária: (a) por que TOP 1000 nasce L (regra da TOP no Sandbox, ex. confirmação automática) e se pode nascer A; ou (b) aceitar que orçamento enviado não se transforma (só o orçamento sem NUNOTA, local); ou (c) outro caminho para quem já é L (não existe serviço validado). A UI mostra "Transformar" para orçamento enviado com `STATUSNOTA` L (canConvert=true após a recusa): rever.
- Restos no Sandbox/staging (pedido de teste): ver a prova abaixo (o NUNOTA 2521 foi excluído; hoje existe só o 2522).

#### 9.71.1 Apagar e recriar numa nota TOP 1000 com STATUSNOTA = L (VALIDATED, Sandbox, 2026-11-30, UMA tentativa, decisão do dono: reprecificar como o Editar)

Método (nenhuma guarda enfraquecida; `evaluateOrderEdit` inalterada): (1) script operador no container do worker, mesma configuração e mesmo gateway real do worker (`loadWorkerConfig`, modo live, campo de origem `AD_FORCEORIGEM`), restrito a staging + `SANKHYA_ENVIRONMENT=sandbox` + host permitido, fixo na NUNOTA 2521 e no pedido de teste; antes de apagar ele relê `readOrderEditFacts` e `findOrderByOrigin` e aborta se a nota não for a do pedido ou tiver financeiro definitivo, ligação de faturamento, liberação ou carga; (2) `CACSP.excluirNotas` na 2521; (3) o caminho normal: `convertQuote` para a TOP 1001 (CLI `order-convert-proof`), em que o worker acha a nota já sumida, retoma sem apagar de novo e recria pela entrega normal com a mesma origem.

- Antes (SELECT): TGFCAB 2521, CODTIPOPER 1000, STATUSNOTA L, VLRNOTA 110.00; TGFITE 3050 e 3051, qtd 1, VLRUNIT 50.00, VLRTOT 50.00; TGFFIN 0 linhas; TGFVAR 0 (por NUNOTA e NUNOTAORIG); sem carga, sem liberação.
- `excluirNotas` na nota L: SIM, `status` 1, `responseBody` vazio; a origem ficou livre (consulta por origem = nenhuma). Ou seja, o Sankhya aceita excluir nota TOP 1000 em STATUSNOTA L sem financeiro definitivo nem faturamento (nenhuma recusa do ERP).
- Depois (SELECT): a 2521 sumiu; nova nota **2522**, CODTIPOPER **1001**, STATUSNOTA **A**, VLRNOTA 110.00 (igual), mesma AD_FORCEORIGEM, uma única nota por origem; TGFITE 2522: 3050 e 3051, qtd 1, VLRUNIT 50.00, VLRTOT 50.00 (idênticos); TGFFIN 1 linha provisória (PROVISAO S); TGFVAR 0. Pedido Force: sent, NUNOTA 2522, TOP 1001, outbox confirmed.
- Observação: a nota recriada nasce em A (a L da 1000 não se repete na 1001, então o estado L é da TOP 1000/da confirmação do orçamento, ainda NEEDS VALIDATION qual). Preço não mudou nesta prova (preços iguais); reprecificação não foi exercitada. Para o app permitir isso, `evaluateOrderEdit`/`convertQuote` precisariam de uma regra para nota L de orçamento: decisão do dono, não implementada.
- Regra do dono 2026-12-01 (corrige "reprecificar como o Editar"): Editar/Transformar não reprecificam, o Sankhya precifica. Evidência de que o `incluirNota` aceita item sem preço: F-44 (item sem `VLRUNIT`, `INFORMARPRECO "False"`, nota 2475) e as notas sem desconto seguintes; com desconto, F-46a (nota 2499: `PERCDESC` descartado com "False"; só `"True"` + `VLRUNIT` + `PERCDESC` em todas as linhas funciona, notas 2500/2506). Nenhuma flag equivalente de "preço automático com desconto" foi encontrada nem validada: NEEDS VALIDATION (não inventada); o contorno com `VLRUNIT` do espelho fica só para notas com desconto. Prova de preço mudado no Sandbox: pendente (será feita pelo dono após o deploy, CLI `order-convert-proof`).
- Notas de teste do Sandbox hoje: 2522 (TOP 1001, pedido de teste). A 2521 foi excluída.

#### 9.71.2 Transformar em pedido com o Sankhya precificando (Sandbox, staging, 2026-12-01, UMA tentativa por caso) — A e B VALIDATED (ver atualização abaixo)
- Cliente 1531 (`CODTAB` 5), produtos 2791 e 3050 (nomes omitidos), qtd 1 cada, orçamento TOP 1000 enviado (STATUSNOTA L), via CLI `order-convert-proof` (código do commit 6636d38b). Leitura no Sandbox só por SELECT.
- **Caso A (TOP 1001, PEDIDO DE VENDA).** Antes: nota 2525, TOP 1000, STATUSNOTA L, VLRNOTA 64.00 (inclui IPI), itens 2791 VLRUNIT 8.30 / VLRTOT 8.30 / VLRIPI 0.81 e 3050 VLRUNIT 50.00 / VLRTOT 50.00 / VLRIPI 4.93, PERCDESC 0, VLRDESC 0, NUTAB 13. Force antes: total 58.00 (8.30 + 50.00), `top_code` 1000. Convert: a nota 2525 deixou de existir e surgiu a 2526, TOP 1001, STATUSNOTA A, VLRNOTA 64.00, VLRIPI 5.74, VLRICMS 10.59, itens idênticos (VLRUNIT 8.30 e 50.00, VLRIPI 0.81/4.93, VLRICMS 1.49/9.10, NUTAB 13), AD_FORCEORIGEM preservado. Force depois: `erp_number` 2526, `top_code` 1001, total 58.00, VLRUNIT 8.30/50.00. A tabela não mudou entre as duas notas, portanto este caso não prova adoção de preço mudado. O corpo enviado não foi capturado (CLI/logs não o imprimem); que o VLRUNIT veio do Sankhya fica NEEDS VALIDATION como fato do corpo (a regra do commit 6636d38b manda omitir, o resultado é consistente).
- Anomalia A: a nota 2526 está correta no Sandbox, mas o pedido no Force ficou `status = unknown` e o `integration_outbox` `send_order` ficou `unknown` / `unclassified` / `waiting_retry` / 4 tentativas (o `edit_order` do convert ficou `confirmed`, `erp_reference` 2525). Causa NÃO investigada (hipótese: leitura de volta cortada pelo limite de requisições abaixo); NEEDS VALIDATION, não contornada.
- **Caso B (TOP 2209, ZFM).** Orçamento nota 2527 (TOP 1000, L, VLRNOTA 64.00, VLRIPI 5.74, VLRICMS 10.59, mesmos itens e preços). O convert ficou `queued`: `edit_order` `pending` com `last_error_class = budget_exhausted` (0 tentativas) e o worker registra "order delivery stopped: the request budget is exhausted" (40/40; o log manda reiniciar o worker para novo orçamento). Classificação: guarda técnica local do worker, NÃO erro do Sankhya nem rejeição de negócio. Nota 2527 intacta no Sandbox (TOP 1000). Não reiniciado nem contornado: diferença ZFM (IPI/ICMS/VLRNOTA) NÃO provada; depende de o dono autorizar reiniciar o worker.
- Notas de teste novas: 2526 (TOP 1001) e 2527 (orçamento, conversão pendente na fila).

- **Atualização (2026-12-01, depois do deploy `df89b6dd`).** Anomalia A resolvida: causa = o papel `force_worker` não tinha UPDATE em `sales_order_item`, e `adoptErpPrices` (grava o preço do Sankhya na linha) falhava com `permission denied`, que virava `unclassified`. Grant acrescentado em `deploy/staging/db-roles.sql` (e teste de papéis); os dois `send_order` parados (notas 2526 e 2530) foram reenfileirados no outbox (só linhas de teste) e terminaram `confirmed`. **Caso B (VALIDATED, UMA tentativa):** o orçamento 2527 virou a nota **2528**, TOP 2209 (PEDIDO DE VENDA - ZFM), STATUSNOTA A, VLRNOTA **58.00**, VLRIPI **0**, VLRICMS 10.59; itens 2791 VLRUNIT 8.3 (VLRICMS 1.49) e 3050 VLRUNIT 50.00 (VLRICMS 9.10), NUTAB 13. Na TOP 1001 (caso A) a mesma cesta dá VLRNOTA 64.00 e VLRIPI 5.74: **a ZFM zera o IPI e mantém o preço unitário**. O pedido no Force ficou `rejected` com `ipi_divergence` (a verificação D-7 compara o IPI gravado com a estimativa do Force, que ainda cobra IPI na ZFM); a nota 2528 existe no Sandbox e não foi reenviada. Lacuna aberta: estimativa de IPI do Force para TOPs de ZFM (regra de negócio, dono decide). Notas de teste novas: 2528 (ZFM).

#### 9.71.3 PRICEVER-1: preço explícito da versão escolhida (Sandbox, staging, 2026-12-01, UMA tentativa por caso) — VALIDATED
- Cliente 1531 (`CODTAB` 5). No Sandbox, `TGFTAB`: NUTAB 11 (DTVIGOR 01/01/2026) e NUTAB 13 (17/08/2026); `TGFEXC` produto 2791 = 7,90 na versão 11 e 8,30 na 13; produto 3050 = 50,00 nas duas. Pré-requisito descoberto: o gateway só espelhava a versão vigente por tabela (`selectEffectiveVersions`); o espelho do Force só tinha a versão 13. Corrigido no commit `4c0b235b` (todas as versões das tabelas configuradas ficam no espelho; o servidor escolhe a vigente pela data e lê o preço sempre por versão).
- Escolha criada no Force (linha em `customer_price_version`: versão 11, válida até 2026-12-31) por operador no banco de staging, sem passar pela rota PUT, portanto sem linha de auditoria; removida ao final.
- **Caso 1, orçamento (TOP 1000):** nota **2529**, itens 2791 **VLRUNIT 7.9** / VLRTOT 7.9 e 3050 50.00; VLRNOTA 63.00. O Sankhya **aceitou** o preço explícito (`INFORMARPRECO "True"` + VLRUNIT) sem corrigir. `NUTAB` gravado nos itens: **13**, não 11: o Sankhya carimba a versão vigente, não a escolhida; o preço sim vale o da versão 11.
- **Caso 2, Transformar em pedido (TOP 1001) com a escolha ativa:** nota **2530**, STATUSNOTA A, VLRNOTA 63.00, VLRIPI 5.7; 2791 **VLRUNIT 7.9**, NUTAB 13. O preço escolhido se manteve.
- **Caso 3, validade vencida (simulada com `valid_until` = 2026-11-30):** novo orçamento, nota **2531**, 2791 **VLRUNIT 8.3**, 3050 50.00, NUTAB 13: o cliente voltou à versão vigente sozinho (avaliado no servidor).
- Notas de teste novas: 2529 (orçamento, substituída pela 2530 na conversão), 2530 (TOP 1001), 2531 (orçamento).

### 9.72 IPI e total pertencem ao Sankhya: Transformar/Editar e TOP ZFM (VALIDATED, Sandbox, SELECT, 2026-12-01)

- Regra: onde o Sankhya precifica (Transformar, Editar) o Force adota VLRUNIT, IPI e total gravados (`sales_order.erp_ipi_amount`, migration 0069); só rejeita (`price_divergence`) onde o Force mandou preço explícito (PRICEVER-1). TOP ZFM (`isIpiFreeTopName`, palavra "ZFM" na descrição) zera o IPI no Sankhya: a D-7 não rejeita por `ipi_divergence` e a estimativa do Force usa IPI zero.
- Antes: pedido 2526 (TOP 1001) rejeitado `price_divergence`; pedido 2528 (TOP 2209) rejeitado `ipi_divergence`, lista 64,00. Depois do reprocessamento (consulta por id de origem, sem segunda escrita): ambos `sent`/confirmed; 2526 IPI 5,74 (total 64,00), 2528 IPI 0,00 (lista 58,00).
- SELECT TGFCAB/TGFITE: 2526 TOP 1001 VLRNOTA 64,00, VLRIPI 5,74; 2528 TOP 2209 VLRNOTA 58,00, VLRIPI 0 (itens IPI 0).
- Novo orçamento 2532 (cliente 1531, 2791 e 3050) → Transformar em PEDIDO DE VENDA: nota 2533, TOP 1001, VLRNOTA 64,00, status `sent` sem "Precisa de correção".
- Novo orçamento 2534 → Transformar em PEDIDO DE VENDA - ZFM: nota 2535, TOP 2209, VLRNOTA 58,00, VLRIPI 0 nos itens; Force `sent`, IPI 0,00.

### 9.74 Carteira do cliente = TGFPAR.CODVEND; troca pelo gerente (Sandbox, SELECT, 2026-12-01) — leitura VALIDATED, gravacao NAO provada

- Unica fonte de carteira encontrada: `TGFPAR.CODVEND`. A FK para `TGFVEN` vale e `TGFVEN` 0 (sem vendedor) existe; por isso o desfazer pode regravar CODVEND = 0.
- O Force grava CODVEND pelo worker (comando `customer.update` com `sellerCode`, origem `force-seller:<lote>:<cliente>`), com releitura antes e depois (SNK-4); o espelho `erp_customer` so muda depois que a releitura confere.
- Gate: mesma flag da edicao (`ERP_CUSTOMER_EDIT_ENABLED`, so staging). A prova de gravacao no Sandbox (cliente de teste, SELECT em TGFPAR antes/depois) esta pendente com o pai.

### 9.73 Regras da TOP baixadas do Sankhya (offline) e bonificação (VALIDATED, Sandbox, SELECT, 2026-12-01)

- Decisão do dono: toda regra de TOP usada pelo Force vem do Sankhya (TGFTOP, versão atual = maior DHALTER das TOPs com flag de mobilidade), é espelhada em `sales.topRules` e vai ao app dentro da configuração de entrada (`orderTops.rules`), ficando no banco local para uso offline. O nome da TOP deixou de decidir (`isIpiFreeTopName` removido).
- Campos espelhados por TOP: `TEMIPI` (hasIpi), `SOMARIPI` (addsIpiToTotal), `USARPRECOCUSTO` (priceBase: P = preço de venda, R = último custo de reposição), `BONIFICACAO` (bonus), `ORCAMENTO` (quote), `CALCDIFALPART` (sharedDifal), `EXIGELIBSEMPRE` (alwaysRequiresRelease). Valor nulo = regra desconhecida: a estimativa atual continua e o Sankhya decide.
- Regra de IPI: TEMIPI='N' ou SOMARIPI='N' ⇒ IPI zero na estimativa (novo pedido, lista offline, PDF do app, site). Valores gravados pelo Sankhya continuam prevalecendo.
- Valores no Sandbox (staging, versão `sankhya-overlay:staging-2026-11-13`): 1000 (hasIpi S, addsIpi S, base P, bonus N, quote S, difal N, release N); 1001 (S, S, P, N, —, S, S); 1051 (S, S, R, **S**, —, S, N); 2209 (**N, N**, P, N, —, N, S).
- Prova (cliente 1531, produtos 2791 e 3050, mesma carteira): orçamento transformado em 1001 → nota 2537, VLRNOTA 64,00, VLRIPI 5,74; em 2209 → nota 2539, VLRNOTA 58,00, VLRIPI 0; Force mostrou o mesmo total em cada caso.
- Bonificação (TOP 1051, BONIFICACAO='S', USARPRECOCUSTO='R'): nota 2541/2543, TGFITE VLRUNIT 0, VLRTOT 0, VLRIPI 0, VLRNOTA 0 porque os produtos de teste não têm linha em TGFCUS (sem custo de reposição). O Sankhya precifica pelo custo; o Force não conhece custo (P-20) e agora adota o que o Sankhya gravou, inclusive preço zero (estado `zero`); antes a adoção falhava na restrição de estado do item e o pedido ficava "unknown". Pedido 2543: `sent`, total 0,00, igual ao SELECT. A TOP 1051 é a única de bonificação da primeira instalação (BONIFICACAO='S'); com custo cadastrado o preço sai do TGFCUS, não verificado nesta rodada.
- Pedido grande: 45 itens em uma única inclusão (nota 2544, 45 itens, VLRNOTA com IPI, valores omitidos) — sem divisão em blocos necessária.

- Prova de volume (CLI de prova): a primeira rajada travou por limite do próprio CLI (pool de 3 conexoes, transacoes aninhadas); o pool do API/worker e 10. CLI ajustado (pool 12, 4 envios simultaneos).

- Prova da troca (Sandbox, 2026-12-01, cliente de teste 1531): TGFPAR.CODVEND 76 -> 9 (lote a04475f7, confirmado, espelho 9); desfazer (lote 8897788c) 9 -> 76, espelho 76. Rajada de volume: 30 notas (2545-2574), 30 origens distintas, nenhuma duplicada, 30/30 enviadas em 55,7 s.

### 9.75 Cabeçalho da nota lido com a etapa (NEEDS VALIDATION na primeira leitura real)

SELECT em `TGFCAB`: `NUNOTA, CODTIPVENDA, VLRNOTA, VLRIPI, DTALTER` (colunas já observadas em outras leituras; `DTALTER` interpretado como horário de Brasília). Consulta separada e tolerante: se recusada, a etapa continua válida e o cabeçalho gravado é mantido.

### 9.76 `CODTIPVENDA` e `DTALTER` no espelho de pedidos (VALIDATED em produção pela leitura da etapa, 2026-12-07)

As duas colunas de 9.75 responderam na primeira leitura real (pedido 27041). O espelho de pedidos criados no Sankhya passa a lê-las também.

### 9.77 Painel Gestão: faturado, pedidos em aberto, meta e vendedores (VALIDATED em produção, SELECT, 2026-12-08; inspeção §8)

Prova contra a planilha mensal do gestor (somente agregados e cadastro de vendedores; valores reais mantidos fora do repositório).

- Meta: `TGFMET` por vendedor, linha geral (`CODPROD` 0). A soma das metas do mês é igual à da planilha.
- Faturado: `TGFCAB` `TIPMOV='V'` com a TOP (`TGFTOP` na versão `DHTIPOPER`) `ATUALFIN=1`, `STATUSNOTA='L'`, não cancelada, mês por `DTNEG`, valor `VLRNOTA - VLRIPI`; devoluções não abatidas. Faturado e semana iguais ao centavo nas linhas conferidas e no grupo Representantes. No total geral houve uma diferença pequena contra a planilha, toda em Televendas, sem nota única desse valor (causa não identificada).
- Pedidos na empresa: `TIPMOV='P'` nas TOPs de `SALES_ORDER_REALIZED_TOPS` ainda não faturados no fim do mês (ligação `TGFVAR`). Igual à planilha em várias linhas; as demais são foto do dia.
- Saldo do mês anterior: faturado no mês com pedido de origem anterior ao mês. A planilha traz menos: ela usa a foto de "na empresa" do fechamento do mês anterior (ex.: pedidos do último dia do mês anterior ficaram fora).
- Vendedor: `CODGER` = supervisor (hoje só um cadastrado para todos). Região: `TGFVEN.CODREG` e `TSIREG` vazios. Grupo (Representantes/Televendas): campo `AD_CODGRUVEN` e tabela de grupos de vendedores vazios. Nome de exibição: usuário `TSIUSU` do vendedor fora do grupo gerencial.

### 9.78 Painel Gestão: histórico de compras e comissão (VALIDATED em produção, SELECT, 2026-12-08; inspeção §8)

- Notas com vendedor existem desde 2026-07. Antes disso há títulos de receber importados (`TGFFIN`, `RECDESP=1`, operação de importação configurada, 2018 em diante): um título por parcela (várias vendas por título importado), valor em `VLRDESDOB`, sem vendedor e sem produtos. Lidos só até o fim do primeiro mês com notas (há lançamentos soltos depois). Venda = parceiro + `NUMNOTA` + `DTNEG`.
- As compras do mês por cliente somam o mesmo valor do faturado do mês (§9.77).
- Comissão: tela de regras de comissionamento do cliente (`AD_REGCOM`, `AD_REGCOMFAI`, `AD_REGCOMGRP`, `AD_REGCOMVEN`); funções `FN_CALC_COMISSAO(vendedor, valor líquido do item, desconto, produto)` e `FN_CALC_COMISSAO_FAT(vendedor, faturado)`, chamadas dentro de SELECT, nomes por configuração. Base: `TIPMOV` V/D, `STATUSNOTA` L, operação com `ATUALCOM=C`, item `VLRTOT - VLRDESC`, devolução negativa. No mês conferido a base e a comissão por item fecharam com a conta do painel; um vendedor tem também comissão sobre faturamento.
- IR retido sobre comissão não está registrado no Sankhya (títulos de comissão sem IRF).
- NEEDS VALIDATION: se o valor sobre faturamento usado no pagamento é o da mesma base de itens usada aqui.
- Leituras por documento do painel (VALIDATED em produção, SELECT, 2026-12-08): faturado e pedidos uma linha por `NUNOTA`, sem repetição; a comissão do mês por nota x taxa x promo soma o mesmo valor da soma anterior. Nenhuma nota ou pedido com valor negativo no período.

### 9.80 Itens excluídos de pedido (`TGFITE_EXC`) (VALIDATED em produção, SELECT, 2026-12-17; inspeção §8)

- `TGFITE_EXC` guarda a cópia do item apagado de `TGFITE`, com `NUNOTA`, `CODPROD`, `QTDNEG`, `VLRTOT`, `VLRDESC`, `VLRIPI` e a data da exclusão (`DHEXCLUSAO`). Há várias linhas por produto quando o item é apagado e digitado de novo: vale a última exclusão, e só quando o produto não está mais em `TGFITE` daquele `NUNOTA`.
- A equipe apaga o item do pedido antes de faturar; comparar quantidade pedida com atendida nos itens restantes não mostra essa falta.
- Valor sem IPI do item excluído: `VLRTOT - VLRDESC`.

### 9.79 Painel Gestão: regras de comissão, previsão e curva ABC

**VALIDATED em produção (somente leitura, 2026-12-08):**

- `FN_CALC_COMISSAO(CODVEND, valor do item, PERCDESC, CODPROD)`: o grupo usado é o grupo pai (`TGFGRU.CODGRUPAI`) do grupo do produto. `FN_CALC_COMISSAO_FAT(CODVEND, total)`: regra sobre o faturamento do mês. As duas funções são reproduzidas em `packages/domain/src/commission-rules.ts`.
- Tabelas: `AD_REGCOM` (`CODREG`, `DESCRICAO`, `ATIVO` 'S', `TIPCOM` 'I' item / 'F' faturamento), `AD_REGCOMFAI` (`CODREG`, `ID`, `COMISSAO`, `TIPCOMI` 'P' percentual, senão valor fixo, `TIPFAT` 'D' desconto, senão valor, `VLRFAI` teto inclusivo), `AD_REGCOMGRP` (`CODREG`, `CODGRUPOPROD`), `AD_REGCOMVEN` (`CODREG`, `CODVEND`).
- Cadastro na data: regra geral por item (faixas de desconto crescentes com comissão decrescente, zero acima da última faixa); regras específicas por grupo de produto e por vendedor, uma regra inativa e uma regra sobre faturamento do vendedor (faixas de faturamento). As faixas e percentuais reais ficam na configuração da instalação, não neste documento.

**VALIDATED em produção (SELECT, 2026-12-08), novembro:**

- Regras ativas: poucos cabeçalhos, faixas, grupos e vendedores (contagens omitidas).
- Linhas faturadas do mês: base e comissão iguais às de 9.78; linhas de pedidos em aberto: sem promo (a TOP promocional não é de pedido).
- Valor por mês x vendedor x cliente x produto: soma dos valores dos itens, ligeiramente acima do faturado do painel, que usa o total da nota sem IPI.
- Faixas sobrepostas (caso real, valores omitidos): um desconto logo acima do limite de uma faixa paga a comissão da faixa seguinte, e vale a faixa do grupo da regra do produto.
- Pedido nascido no Sankhya: cabeçalho com `VLRFRETE`, `CIF_FOB`, `CODPARCTRANSP` (nome em `TGFPAR`), `OBSERVACAO`; itens com `VLRIPI`. Em quase todos os pedidos de 60 dias, `VLRNOTA` = itens líquidos + IPI + frete.

- A cada sincronização as regras espelhadas são comparadas com o resultado da função (`erp_commission_check`); com qualquer divergência a previsão não é mostrada.

**Curva ABC fecha com o faturado (implementado e validado 2026-12-09, SELECT em produção):**

- Achado: o valor da nota (`VLRNOTA - VLRIPI`, base do Faturado) difere da soma dos itens (`VLRTOT - VLRDESC`) em poucas notas. TOP 1124: cabeçalho menor que os itens (ICMS desonerado). TOP 1101: frete no cabeçalho, nota maior que os itens. Nenhum campo de desconto de cabeçalho explica; não foi preciso entendê-lo para fechar a conta.
- Regra adotada em `managementItemSaleSpec`: item = valor do item x valor da nota / soma dos itens da nota (arredondado a centavos), com a sobra de centavos no primeiro item (`SEQUENCIA`). Nota com soma de itens zero leva o valor da nota inteiro no primeiro item. Notas sem cliente (`CODPARC` 0) continuam fora da curva (nenhuma hoje).
- Resultado, leitura única em produção (curva menos faturado por mês): diferença 0,00 em todos os meses da janela.
**Nomes dos produtos da curva ABC (implementado 2026-12-09; VALIDATED em produção, SELECT, 2026-12-09: nenhum produto vendido na janela sem cadastro em `TGFPRO` nem sem descrição):**

- Motivo: produtos vendidos fora do catálogo vendável (`erp_product`) apareciam pelo código. Leitura `readManagementProductNames`: um registro por produto distinto dos itens faturados da janela da curva (mesma regra de nota faturada e mesmos limites `[primeiro dia do mês mais antigo, primeiro dia do mês seguinte ao atual)` de `readManagementItemSales`), com `TRIM(TGFPRO.DESCRPROD)` (a coluna do catálogo). Descrição em branco: o produto não é entregue e nada é gravado. Gravação em `erp_panel_product_name`, na mesma transação que `erp_panel_item_sale` (entidade `managementItemSales`); falha na leitura mantém as duas tabelas como estavam.
- SQL (somente SELECT; `{FROM}`/`{TO}` = datas da janela):
  `SELECT P.CODPROD AS CODPROD, TRIM(P.DESCRPROD) AS DESCRPROD FROM (SELECT DISTINCT I.CODPROD AS CODPROD FROM TGFCAB C INNER JOIN TGFTOP T ON T.CODTIPOPER = C.CODTIPOPER AND T.DHALTER = C.DHTIPOPER INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA WHERE C.TIPMOV = 'V' AND T.ATUALFIN = 1 AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S' AND C.DTNEG >= TO_DATE('{FROM}', 'YYYY-MM-DD') AND C.CODPARC > 0 AND C.DTNEG < TO_DATE('{TO}', 'YYYY-MM-DD')) D INNER JOIN TGFPRO P ON P.CODPROD = D.CODPROD WHERE TRIM(P.DESCRPROD) IS NOT NULL ORDER BY CODPROD`
- Tempo da leitura completa (DISTINCT sobre TGFITE na janela de 13 meses): a medir na primeira sincronização de produção.
