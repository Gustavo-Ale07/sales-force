/* eslint-disable @typescript-eslint/no-require-imports */
// Fail-closed check of what is about to be published as an OTA update (plain CommonJS: used by scripts/publish-ota-*.mjs and by jest).
// An update reaches every phone of its channel, so the resolved Expo config AND the exported bundle must belong to that channel.

const { PRODUCTION, STAGING } = require("./app-variant");

// The allowed server origin of each channel is installation configuration (SF_STAGING_ORIGIN / SF_PRODUCTION_ORIGIN, see
// .env.private.example); there is no default, so a missing value refuses the publication.

/**
 * Reasons to refuse the publication (empty when safe).
 * @param {"staging"|"production"} channel the EAS branch being published
 * @param {object} config the resolved Expo config (`expo config --json`) of this publication
 * @param {Buffer[]} bundles the exported Android bundles that will be uploaded
 * @param {{staging?: string, production?: string}} origins the https origin of the staging and production servers (installation configuration)
 */
function otaProblems(channel, config, bundles, origins = {}) {
  if (channel !== "staging" && channel !== "production") return [`unknown channel "${channel}"`];
  const identity = channel === "production" ? PRODUCTION : STAGING;
  const other = channel === "production" ? "staging" : "production";
  const problems = [];
  for (const name of ["staging", "production"]) {
    if (!/^https:\/\/[^/?#\s@]+$/i.test(origins?.[name] ?? "")) problems.push(`the ${name} server origin (SF_${name.toUpperCase()}_ORIGIN) is missing or is not an https origin`);
  }
  if (problems.length > 0) return problems;
  const variant = config?.extra?.appVariant;
  if (variant !== channel) problems.push(`the package variant is "${variant ?? "development"}", the channel is "${channel}"`);
  if (config?.name !== identity.name) problems.push(`the app name is "${config?.name}", expected "${identity.name}"`);
  if (config?.android?.package !== identity.applicationId) problems.push(`the application id is "${config?.android?.package}", expected "${identity.applicationId}"`);
  if (identity.version !== undefined && config?.version !== identity.version) problems.push(`the version is "${config?.version}", expected "${identity.version}"`);
  const header = config?.updates?.requestHeaders?.["expo-channel-name"];
  if (header !== channel) problems.push(`the update channel header is "${header ?? "none"}", expected "${channel}"`);
  if (bundles.length === 0) problems.push("no Android bundle was exported");
  else {
    if (!bundles.some((bundle) => bundle.includes(origins[channel]))) problems.push(`the bundle does not carry the allowed origin ${origins[channel]}`);
    if (bundles.some((bundle) => bundle.includes(new URL(origins[other]).host))) problems.push(`the bundle carries the ${other} address`);
  }
  return problems;
}

module.exports = { otaProblems };
