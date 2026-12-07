/* eslint-disable @typescript-eslint/no-require-imports */
// Fail-closed check of what is about to be published as an OTA update (plain CommonJS: used by scripts/publish-ota-*.mjs and by jest).
// An update reaches every phone of its channel, so the resolved Expo config AND the exported bundle must belong to that channel.

const { PRODUCTION, STAGING } = require("./app-variant");

const ORIGINS = {
  staging: "https://force-teste.sistemasplac.com.br",
  production: "https://force.sistemasplac.com.br",
};

/**
 * Reasons to refuse the publication (empty when safe).
 * @param {"staging"|"production"} channel the EAS branch being published
 * @param {object} config the resolved Expo config (`expo config --json`) of this publication
 * @param {Buffer[]} bundles the exported Android bundles that will be uploaded
 */
function otaProblems(channel, config, bundles) {
  if (channel !== "staging" && channel !== "production") return [`unknown channel "${channel}"`];
  const identity = channel === "production" ? PRODUCTION : STAGING;
  const other = channel === "production" ? "staging" : "production";
  const problems = [];
  const variant = config?.extra?.appVariant;
  if (variant !== channel) problems.push(`the package variant is "${variant ?? "development"}", the channel is "${channel}"`);
  if (config?.name !== identity.name) problems.push(`the app name is "${config?.name}", expected "${identity.name}"`);
  if (config?.android?.package !== identity.applicationId) problems.push(`the application id is "${config?.android?.package}", expected "${identity.applicationId}"`);
  if (identity.version !== undefined && config?.version !== identity.version) problems.push(`the version is "${config?.version}", expected "${identity.version}"`);
  const header = config?.updates?.requestHeaders?.["expo-channel-name"];
  if (header !== channel) problems.push(`the update channel header is "${header ?? "none"}", expected "${channel}"`);
  if (bundles.length === 0) problems.push("no Android bundle was exported");
  else {
    if (!bundles.some((bundle) => bundle.includes(ORIGINS[channel]))) problems.push(`the bundle does not carry the allowed origin ${ORIGINS[channel]}`);
    if (bundles.some((bundle) => bundle.includes(new URL(ORIGINS[other]).host))) problems.push(`the bundle carries the ${other} address`);
  }
  return problems;
}

module.exports = { otaProblems, ORIGINS };
