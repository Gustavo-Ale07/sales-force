// Dynamic Expo config: app.json is the base; APP_VARIANT (development | staging) selects the identity.
// See STAGING_BUILD.md. The guard lives in app-variant.js (unit-tested).
const { applyVariant, STAGING } = require("./app-variant");

// app.json carries no version: the development build takes the staging one; each variant sets its own (product-version.json).
module.exports = ({ config }) => applyVariant({ ...config, version: STAGING.version });
