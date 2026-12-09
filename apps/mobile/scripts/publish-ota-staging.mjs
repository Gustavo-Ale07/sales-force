#!/usr/bin/env node
// Unico caminho para publicar OTA do staging (STAGING_BUILD.md, "OTA"). Nunca rode `eas update` solto.
// Define as variaveis do build staging; publish-ota.mjs exporta, recusa se a variante nao bater com o canal e so entao publica.
// Uso: node scripts/publish-ota-staging.mjs "<mensagem do update>"
import { publishOta } from './publish-ota.mjs';
import { loadServerOrigins } from './private-config.mjs';

const API_URL = loadServerOrigins().staging; // installation configuration (.env.private), no default
const env = {
  ...process.env,
  APP_VARIANT: 'staging',
  SF_BUILD_PROFILE: 'staging',
  EXPO_PUBLIC_BUILD_PROFILE: 'staging',
  EXPO_PUBLIC_API_URL: API_URL,
  EXPO_PUBLIC_ALLOWED_API_ORIGIN: API_URL, // the staging app only accepts the staging server code (inlined in the bundle)
  EXPO_UPDATES_URL: 'https://u.expo.dev/1c87d85a-9a13-4e9a-8b95-43dda00748c5',
};

publishOta('staging', env, process.argv[2]);
