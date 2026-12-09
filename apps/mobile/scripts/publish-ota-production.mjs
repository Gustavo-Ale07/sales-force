#!/usr/bin/env node
// Unico caminho para publicar OTA da PRODUCAO (canal production; o endereco do servidor vem do codigo de servidor, nao do bundle).
// Nunca rode `eas update` solto. Define as variaveis do build production; publish-ota.mjs exporta, recusa se a variante nao
// bater com o canal e so entao publica. Uso: node scripts/publish-ota-production.mjs "<mensagem do update>"
import { publishOta } from './publish-ota.mjs';
import { loadServerOrigins } from './private-config.mjs';

const env = {
  ...process.env,
  APP_VARIANT: 'production',
  SF_BUILD_PROFILE: 'production',
  EXPO_PUBLIC_BUILD_PROFILE: 'production',
  EXPO_PUBLIC_ALLOWED_API_ORIGIN: loadServerOrigins().production, // the production app only accepts the production server code (inlined in the bundle)
  EXPO_UPDATES_URL: 'https://u.expo.dev/1c87d85a-9a13-4e9a-8b95-43dda00748c5',
};
delete env.EXPO_PUBLIC_API_URL; // production takes the address from the server code (SRV-1)

publishOta('production', env, process.argv[2]);
