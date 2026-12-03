# Staging build (Android) — Sales Force STG

Status: owner-approved 2026-10-02 for staging only. The agent has not executed any Expo login, EAS build or credential step; the offline checks under "Offline verification" were run locally. Production identity and signing are a separate, later decision and are intentionally NOT configured (no `production` profile in `eas.json`, and `APP_VARIANT=production` fails the config).

## Identity and variants

| | development (default) | staging |
|---|---|---|
| `APP_VARIANT` | unset / `development` | `staging` |
| Android package / iOS bundle id | `br.com.plac.salesforce.dev` | `br.com.plac.force.staging` |
| Name / scheme | Force / `salesforce` | Sales Force STG / `salesforce-stg` |
| API | LAN/dev (`EXPO_PUBLIC_API_URL`, http allowed only by the existing dev-only cleartext flags) | `https://force-teste.sistemasplac.com.br`, https only |
| Bundle | dev client or local standalone (unchanged) | standalone release bundle: no Metro, no dev client |

Production id (owner ruling 2026-10-28: `br.com.plac.force`; staging = production id + `.staging`) is not set anywhere. A Play/App Store id change later means a new app: decide before launch.

## Build-time guard (fail-closed)

`app.config.js` applies `app-variant.js` to the base `app.json`. For `APP_VARIANT=staging` the config load (hence `eas build`, `expo prebuild`, `expo config`) throws if:

- `EXPO_PUBLIC_API_URL` is empty, not a bare origin, not `https://`, or its host is localhost, a single-label/`.local`/`.lan`/`.internal` name, a private/loopback/link-local/CGNAT IP, `10.0.2.2`, an IPv6 local address, or a numeric/hex IP form;
- `SF_ALLOW_CLEARTEXT` or `EXPO_PUBLIC_ALLOW_CLEARTEXT` is set (any value), or `SF_BUILD_PROFILE`/`EXPO_PUBLIC_BUILD_PROFILE` is a dev profile;
- debug signing is configured (`SF_DEBUG_SIGNING`, a keystore env var pointing at `debug.keystore`, or debug signing in the Android config).

The existing `plugins/with-dev-cleartext.js` stays in the plugin list and writes `usesCleartextTraffic="false"` whenever `SF_ALLOW_CLEARTEXT` is unset, so staging manifests forbid cleartext. The JS side (`src/config.ts`) also refuses `http:` outside `__DEV__` unless the dev flags are present. Tests: `src/dev/app-variant.test.ts`.

The `staging` profile in `eas.json` sets `APP_VARIANT`, `SF_BUILD_PROFILE=staging`, `EXPO_PUBLIC_BUILD_PROFILE=staging` and `EXPO_PUBLIC_API_URL` (the project's real mechanism: `EXPO_PUBLIC_*` is inlined at bundle time). `distribution: internal`, `buildType: apk` (an APK installs directly from the EAS internal link/QR; an AAB cannot be sideloaded and is only needed for Play, a later decision), `appVersionSource: local` (no autoIncrement): `version` and `android.versionCode` live only in `app.json`, bumped by hand before each build and read by `scripts/publish-android.mjs` flags.

## Signing strategy

- Staging has its own signing key. The `debug.keystore` is never used.
- EAS-managed credentials for the `staging` profile (EAS generates and stores the upload/signing keystore on Expo servers). Acceptable for staging.
- Never commit keystores, passwords, key aliases/passwords, `credentials.json` or Google service files (`.gitignore` covers `*.jks`, `*.keystore`, `credentials.json`, `google-services.json`, `GoogleService-Info.plist`, `*.p8`, `*.p12`). Do not use `credentialsSource: local`.
- Production signing (Play App Signing vs. own key) is a separate decision.

## Release signing fail-closed check

`expo prebuild` generates `buildTypes.release { signingConfig signingConfigs.debug }` (verified on the generated `app/build.gradle`; `app/debug.keystore` is also generated). On EAS with managed credentials EAS replaces that signing config before Gradle runs. To make sure a staging APK can never ship debug-signed, `plugins/with-staging-signing-guard.js` (active only when `APP_VARIANT=staging` at prebuild) appends a `gradle.taskGraph.whenReady` check that throws when an `:app` `assemble|bundle|package` Release task is scheduled and the release signing config is `debug`, uses `debug.keystore`, or is missing. Verified locally: `gradlew --offline :app:assembleRelease` on a throwaway prebuild fails with "Staging release build refused", and passes the check once a non-debug config is set. The staging variant also blocks `SYSTEM_ALERT_WINDOW` (dev-menu overlay).

## Offline verification (2026-10-02, throwaway copy, repo untouched)

- Prebuild manifest (staging): `usesCleartextTraffic="false"`, `allowBackup="false"`, no `debuggable`, label "Sales Force STG", scheme `salesforce-stg`, `applicationId`/`namespace` `br.com.plac.force.staging`.
- `expo-dev-client`/`expo-dev-launcher`/`expo-dev-menu` are still autolinked (dependency of the app) but the launcher is compiled as the no-op `disableInRelease` variant in release (`expo.devlauncher.configureInRelease` is unset; never set it). The dev-client URL scheme `exp+force` remains in the manifest. Fully removing the module from staging would need a separate package/profile decision.
- `expo export --platform android` works offline. Bundle scan: no 127.0.0.1, 192.168., 10.0.2.2, demo domain or demo password. Only `http://localhost:8081` (React Native dev-server fallback, dead in release) and JSON-schema `http://json-schema.org` URLs appear. The whole `app.json` is embedded because `src/app-info.ts` imports it for the version, so the base (dev) package id and the provisional-id notice string ship in the bundle (cosmetic, no secret).

## Blocker for the final artifact (needs external EAS configuration that does not exist yet)

`eas login` (company Expo account), `eas init` (project id/owner in config), the managed Android keystore (`eas credentials`), and the project id. Until then no signed staging APK can be produced.

## Steps the owner must do (not executed by the agent)

1. Use an Expo account owned by the company (not personal); enable MFA on it before anything else.
2. `npm i -g eas-cli` (or `npx eas-cli`), then `eas login`.
3. From `apps/mobile`: `eas init` (links the project; this writes `extra.eas.projectId`/`owner` into the config, review and commit that diff deliberately).
4. `eas credentials --platform android` and select the `staging` profile: let EAS generate the managed keystore.
5. Back up the credentials immediately: in the same menu download the keystore, store it with its alias/passwords in the company password manager/secure vault (outside the repo); record the SHA-1/SHA-256 fingerprints. Losing the key means users must reinstall under a new key.
6. Confirm the API is live at `https://force-teste.sistemasplac.com.br` with a valid certificate (the guard checks the URL shape, not reachability).
7. Build: `eas build --platform android --profile staging`. Install via the internal distribution link; verify the app shows "Sales Force STG", logs in against staging, and that a `http://` URL is refused.
8. Staging sends nothing to production Sankhya; do not put secrets in `eas.json` env (all values there are public and inlined into the bundle). Secrets, if ever needed, use EAS secrets and never `EXPO_PUBLIC_*`.

Validate locally without Expo servers: `APP_VARIANT=staging EXPO_PUBLIC_API_URL=https://force-teste.sistemasplac.com.br EXPO_OFFLINE=1 npx expo config --type public`.

## Updates URL (EXPO_UPDATES_URL)

`build.staging.env` in `eas.json` carries `EXPO_UPDATES_URL` (`https://u.expo.dev/<project id>`), right after `EXPO_PUBLIC_API_URL`. The project id (a public identifier, not a secret) comes from `eas init` and is also in `app.json` (`extra.eas.projectId`, plus `owner` and `slug` `force`). If the variable is removed or not https, `updatesConfig` keeps expo-updates disabled (fail-closed).

## Runtime version (expo-updates)

`runtimeVersion` is `{ policy: "appVersion" }`, i.e. the app `version` in `app.json`. The `fingerprint` policy was dropped (2026-11-11): the EAS build failed with "Runtime version calculated on local machine not equal to runtime version calculated during build" because the fingerprint computed on Windows differs from the one computed on EAS (Linux) over the pnpm `node_modules`. Rule: whenever a native dependency changes (a new or upgraded package with native code, a config plugin, SDK upgrade), raise `version` in `app.json` (and `android.versionCode`). An OTA update is only delivered to builds with the same `version`; JS-only changes can ship as an update without a bump. `newArchEnabled` was removed from `app.json` (not accepted by the SDK 57 schema; the New Architecture is the only one in React Native 0.86, so behavior is unchanged).

## OTA (`eas update`): always `--clear-cache` (owner rule, 2026-11-24)

**Único caminho (owner rule, 2026-11-25): `node apps/mobile/scripts/publish-ota-staging.mjs "<o que mudou>"`. Nunca rode `eas update` solto.** O script define `APP_VARIANT`, `SF_BUILD_PROFILE`, `EXPO_PUBLIC_BUILD_PROFILE`, `EXPO_PUBLIC_API_URL` e `EXPO_UPDATES_URL`, exporta o bundle android com `--clear`, aborta sem publicar se o bundle não contiver `force-teste.sistemasplac.com.br` e só então roda `eas update --branch staging --clear-cache --environment preview`. Motivo: o OTA de `edaed6e` saiu sem a variável e o app abriu com "Servidor não configurado".

Every `eas update` MUST be run with `--clear-cache`, with `EXPO_PUBLIC_API_URL` set to the staging API (`https://force-teste.sistemasplac.com.br`) in the same command:

`EXPO_PUBLIC_API_URL=https://force-teste.sistemasplac.com.br npx eas update --branch staging --clear-cache --message "<what changed>"`

Why: Metro reuses cached bundles. A bundle produced without `EXPO_PUBLIC_API_URL` has the empty value inlined at build time, and the app then boots with "Servidor não configurado". Without `--clear-cache` an update can silently reuse that contaminated cache.

Contamination: `pnpm --filter @salesforce/mobile run bundle:check` and any other local `expo export` or `expo start` run WITHOUT `EXPO_PUBLIC_API_URL` poison the same Metro cache. After any such run, the next `eas update` still needs `--clear-cache` (it always does). To check a bundle locally, set the variable in that command too.

Before publishing, confirm the variable is set in the shell and that the update goes to the branch linked to the `staging` channel of the installed build (the `--branch staging` name above is the expected one; check it with `eas channel:view staging` before the first publish).

## Workspace packages on EAS (no `dist/`)

`@salesforce/domain` and `@salesforce/contracts` export from `dist/` (gitignored, built by `tsc -p tsconfig.build.json`). EAS receives the repository without any build output, so Metro ("Bundle JavaScript") could not resolve them. Rule: **EAS has no `dist/`, so the hook compiles the workspace packages.** `apps/mobile/package.json` defines `eas-build-post-install`, which EAS runs after the install: `pnpm --filter @salesforce/domain run build && pnpm --filter @salesforce/contracts run build` (domain first, contracts depends on it). `--filter` resolves from any directory inside the workspace, so the hook works regardless of the working directory. `@salesforce/mobile-db` exports straight from `src` and needs no build; server, web, `sankhya` and `db` are not built. If the mobile app starts importing another dist-based workspace package, add it to the hook (in dependency order).

## Push de etapa do pedido (FCM) — passos de build

O plugin `expo-notifications` está em `app.json` (canal padrão `default`, nome "Avisos", cor navy). `android.googleServicesFile` NÃO está no repositório: `app-variant.js` só o define quando a variável de ambiente `GOOGLE_SERVICES_JSON` aponta para um arquivo que existe. Sem a variável o build funciona normalmente, sem push (a central de Notificações segue funcionando). Pacotes: produção `br.com.plac.force`, staging `br.com.plac.force.staging`. Cada pacote precisa estar registrado como app Android no projeto Firebase, e o `google-services.json` deve conter o pacote do build; um arquivo de pacote diferente quebra o build do Gradle.

1. No Firebase, registre os dois pacotes e baixe o `google-services.json` (um arquivo com os dois clientes, ou um por ambiente).
2. Suba a chave de serviço FCM V1 do projeto Firebase para as credenciais Android do projeto no EAS (`eas credentials`, Android, Google Service Account Key for FCM V1). Sem ela o Expo não entrega o push.
3. Crie no EAS uma variável de ambiente do tipo arquivo `GOOGLE_SERVICES_JSON` com o conteúdo do `google-services.json` (`eas env:create --name GOOGLE_SERVICES_JSON --type file ...`), visível ao ambiente do perfil usado. Localmente: `GOOGLE_SERVICES_JSON=<caminho>` antes de `expo prebuild`/`eas build --local`.
4. Aumente `android.versionCode` (e `version` se a política exigir) em `app.json`/`app-variant.js`; plugin e Firebase são nativos, então é um APK novo, não OTA.
5. Gere o APK pelo caminho de sempre. Nenhum desses arquivos entra no Git (`.gitignore`: `google-services*.json`, `*service-account*.json`, `credentials/`).

Aparelho: o app pergunta com o próprio diálogo do Force ("Ativar" / "Agora não") antes do pedido do sistema; "Agora não" não pergunta de novo na sessão e volta no próximo login ou em Perfil > Avisos.

## Not covered

iOS (needs Apple account/EAS credentials; the bundle id is set, nothing else), Play Store, production profile, OTA updates channel, Sentry. No APK was built and signed: the final manifest and signature are unverified until the EAS build exists (check the signer fingerprint with `apksigner verify --print-certs` against the recorded keystore).
