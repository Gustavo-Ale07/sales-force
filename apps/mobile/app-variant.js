// Build-variant selection and fail-closed staging guard for app.config.js (plain CommonJS, loaded by Expo and by jest).
// APP_VARIANT: unset/"development" keeps the existing dev identity from app.json; "staging" is the first
// distributable identity (owner-approved 2026-10-02). There is deliberately no "production" variant yet: the
// production application id and signing are a separate, later decision, so an unknown variant fails the build.

// The product version (shown by the app and the site) lives only in this file; versionCode is the Android build counter.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PRODUCT_VERSION = require("../../packages/contracts/product-version.json");
const STAGING = {
  version: PRODUCT_VERSION.staging,
  name: "Force Teste",
  scheme: "salesforce-stg",
  applicationId: "br.com.plac.force.staging",
};
const PRODUCTION = {
  name: "Force",
  scheme: "salesforce",
  applicationId: "br.com.plac.force",
  version: PRODUCT_VERSION.production,
  versionCode: 3,
};
const VARIANTS = new Set(["development", "staging", "production"]);
const INSTALL_PERMISSION = "android.permission.REQUEST_INSTALL_PACKAGES"; // in-app APK update (stage B, layer 2)

/**
 * Layer 1 (expo-updates). Channel = variant. The update server URL belongs to the owner's EAS project and is never
 * committed: it comes from EXPO_UPDATES_URL (https only). Without it, updates stay disabled (fail-closed).
 */
function updatesConfig(env, channel) {
  const url = (env.EXPO_UPDATES_URL ?? "").trim();
  if (url === "" || !/^https:\/\/[^\s?#@]+$/i.test(url)) return { enabled: false };
  return { enabled: true, url, checkAutomatically: "ON_LOAD", fallbackToCacheTimeout: 0, requestHeaders: { "expo-channel-name": channel } };
}

function isPrivateOrLocalHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".lan") || h.endsWith(".internal")) return true;
  if (h === "::1" || h === "::" || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h) || h.startsWith("::ffff:")) return true;
  if (!h.includes(".") && !h.includes(":")) return true; // single-label host (intranet name)
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h); // numeric host forms that resolve to an IP
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require("node:fs");

/** EXPO_PUBLIC_ALLOWED_API_ORIGIN: the only API origin the app accepts in a server code (https, no path). Required in staging and production builds (owner decision 2026-12-04): no APK or OTA leaves without the environment restriction. */
function allowedOriginProblems(env, label) {
  const raw = (env.EXPO_PUBLIC_ALLOWED_API_ORIGIN ?? "").trim();
  if (raw === "") return [`EXPO_PUBLIC_ALLOWED_API_ORIGIN is required in ${label}: the build must be restricted to the server code of its own environment`];
  return /^https:\/\/[^/?#\s@]+$/i.test(raw) ? [] : [`EXPO_PUBLIC_ALLOWED_API_ORIGIN must be only an https origin (no path, credentials or query) in ${label}`];
}

function isSet(value) {
  return value !== undefined && value !== "";
}

/** Reasons the staging variant must refuse to configure (empty when safe). Pure: takes env and the base config. */
function stagingProblems(env, config = {}) {
  const problems = [...allowedOriginProblems(env, "staging")];
  const raw = (env.EXPO_PUBLIC_API_URL ?? "").trim();
  if (raw === "") {
    problems.push("EXPO_PUBLIC_API_URL is empty; staging needs the https API origin");
  } else {
    const match = /^(https?):\/\/([^/?#\s@]+)$/i.exec(raw);
    if (!match) problems.push("EXPO_PUBLIC_API_URL must be only an origin (scheme://host[:port], no path, credentials or query)");
    else if (match[1].toLowerCase() !== "https") problems.push("EXPO_PUBLIC_API_URL must use https://");
    else {
      let host = match[2];
      host = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.replace(/:\d*$/, "");
      if (host === "10.0.2.2" || isPrivateOrLocalHost(host)) problems.push(`EXPO_PUBLIC_API_URL host "${host}" is local/private (localhost, LAN, 10.0.2.2 are refused)`);
    }
  }
  if (isSet(env.SF_ALLOW_CLEARTEXT)) problems.push("SF_ALLOW_CLEARTEXT is set; cleartext is never allowed in staging");
  if (isSet(env.EXPO_PUBLIC_ALLOW_CLEARTEXT)) problems.push("EXPO_PUBLIC_ALLOW_CLEARTEXT is set; cleartext is never allowed in staging");
  for (const name of ["SF_BUILD_PROFILE", "EXPO_PUBLIC_BUILD_PROFILE"]) {
    const profile = env[name];
    if (typeof profile === "string" && ["dev", "development"].includes(profile.toLowerCase())) problems.push(`${name} is a dev profile; staging must not run as dev`);
  }
  if (isSet(env.SF_DEBUG_SIGNING)) problems.push("SF_DEBUG_SIGNING is set; staging must never use a debug signing key");
  for (const name of ["SF_ANDROID_KEYSTORE", "ANDROID_KEYSTORE_PATH", "EAS_LOCAL_KEYSTORE"]) {
    if (/debug\.keystore/i.test(env[name] ?? "")) problems.push(`${name} points at debug.keystore; staging must never use a debug signing key`);
  }
  const android = config.android ?? {};
  if (JSON.stringify(android).toLowerCase().includes("debug.keystore") || android.debugSigning !== undefined) problems.push("the Android config references debug signing");
  return problems;
}

/**
 * Reasons the production variant must refuse to configure (empty when safe). The server address is NOT baked in: it comes from the
 * server code the user adds on first open (SRV-1), so EXPO_PUBLIC_API_URL must be absent. Never cleartext, never debug signing.
 */
function productionProblems(env, config = {}) {
  const problems = [...allowedOriginProblems(env, "production")];
  if (isSet((env.EXPO_PUBLIC_API_URL ?? "").trim())) problems.push("EXPO_PUBLIC_API_URL is set; the production app takes the server address from the server code (SRV-1)");
  if (isSet(env.SF_ALLOW_CLEARTEXT)) problems.push("SF_ALLOW_CLEARTEXT is set; cleartext is never allowed in production");
  if (isSet(env.EXPO_PUBLIC_ALLOW_CLEARTEXT)) problems.push("EXPO_PUBLIC_ALLOW_CLEARTEXT is set; cleartext is never allowed in production");
  for (const name of ["SF_BUILD_PROFILE", "EXPO_PUBLIC_BUILD_PROFILE"]) {
    const profile = (env[name] ?? "").toLowerCase();
    if (profile !== "production") problems.push(name + " must be production");
  }
  if (isSet(env.SF_DEBUG_SIGNING)) problems.push("SF_DEBUG_SIGNING is set; production must never use a debug signing key");
  for (const name of ["SF_ANDROID_KEYSTORE", "ANDROID_KEYSTORE_PATH", "EAS_LOCAL_KEYSTORE"]) {
    if (/debug.keystore/i.test(env[name] ?? "")) problems.push(name + " points at debug.keystore; production must never use a debug signing key");
  }
  const android = config.android ?? {};
  if (JSON.stringify(android).toLowerCase().includes("debug.keystore") || android.debugSigning !== undefined) problems.push("the Android config references debug signing");
  return problems;
}

/**
 * Push (FCM): `android.googleServicesFile` comes ONLY from the GOOGLE_SERVICES_JSON environment variable (a file path; an EAS "file"
 * variable is exactly that) and only when that file exists. The Firebase file is never committed. Without it the build still works, just
 * without push (the app keeps the notification central). Returns the config untouched when there is nothing to add.
 */
function withPushCredentials(config, env = process.env, exists = fs.existsSync) {
  const path = (env.GOOGLE_SERVICES_JSON ?? "").trim();
  if (path === "" || !exists(path)) return config;
  return { ...config, android: { ...config.android, googleServicesFile: path } };
}

/** Applies the APP_VARIANT to the base (app.json) config, then the push credentials. Throws on an unknown variant or an unsafe staging/production setup. */
function applyVariant(config, env = process.env, exists = fs.existsSync) {
  return withPushCredentials(applyVariantIdentity(config, env), env, exists);
}

function applyVariantIdentity(config, env) {
  const variant = (env.APP_VARIANT ?? "development").trim().toLowerCase() || "development";
  if (!VARIANTS.has(variant)) throw new Error(`Unknown APP_VARIANT "${env.APP_VARIANT}". Allowed: development, staging, production.`);
  if (variant === "development") return config;
  if (variant === "production") {
    const productionIssues = productionProblems(env, config);
    if (productionIssues.length > 0) throw new Error(`Refusing to configure the production build:\n- ${productionIssues.join("\n- ")}`);
    const productionExtra = { ...(config.extra ?? {}) };
    delete productionExtra.notice;
    return {
      ...config,
      name: PRODUCTION.name,
      version: PRODUCTION.version,
      scheme: PRODUCTION.scheme,
      ios: { ...config.ios, bundleIdentifier: PRODUCTION.applicationId },
      android: { ...config.android, package: PRODUCTION.applicationId, versionCode: PRODUCTION.versionCode, allowBackup: false, permissions: [...new Set([...(config.android?.permissions ?? []), INSTALL_PERMISSION])], blockedPermissions: [...new Set([...(config.android?.blockedPermissions ?? []), "android.permission.SYSTEM_ALERT_WINDOW"])] },
      runtimeVersion: { policy: "appVersion" },
      updates: updatesConfig(env, "production"),
      plugins: [...new Set([...(config.plugins ?? []), "expo-updates"])],
      extra: { ...productionExtra, appVariant: "production" },
    };
  }
  const problems = stagingProblems(env, config);
  if (problems.length > 0) throw new Error(`Refusing to configure the staging build:\n- ${problems.join("\n- ")}`);
  const extra = { ...(config.extra ?? {}) };
  delete extra.notice;
  return {
    ...config,
    name: STAGING.name,
    version: STAGING.version,
    scheme: STAGING.scheme,
    ios: { ...config.ios, bundleIdentifier: STAGING.applicationId },
    android: { ...config.android, package: STAGING.applicationId, allowBackup: false, permissions: [...new Set([...(config.android?.permissions ?? []), INSTALL_PERMISSION])], blockedPermissions: [...new Set([...(config.android?.blockedPermissions ?? []), "android.permission.SYSTEM_ALERT_WINDOW"])] },
    runtimeVersion: { policy: "appVersion" },
    updates: updatesConfig(env, "staging"),
    plugins: [...new Set([...(config.plugins ?? []), "expo-updates"])],
    extra: { ...extra, appVariant: "staging" },
  };
}

module.exports = { applyVariant, withPushCredentials, productionProblems, PRODUCTION, updatesConfig, INSTALL_PERMISSION, stagingProblems, isPrivateOrLocalHost, STAGING };
