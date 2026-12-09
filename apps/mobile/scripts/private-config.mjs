// Installation-specific values for the OTA scripts: the https origin of the staging and production servers.
// They come from the process environment or from the git-ignored apps/mobile/.env.private (template: ota.env.example).
// There is no default: a missing value stops the publication before anything is exported or uploaded.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const values = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match !== null && !line.trimStart().startsWith('#')) values[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return values;
}

/** @returns {{ staging: string, production: string }} the server origins (https, no path). */
export function loadServerOrigins() {
  const file = readEnvFile(join(root, '.env.private'));
  const staging = process.env.SF_STAGING_ORIGIN ?? file.SF_STAGING_ORIGIN ?? '';
  const production = process.env.SF_PRODUCTION_ORIGIN ?? file.SF_PRODUCTION_ORIGIN ?? '';
  const missing = [['SF_STAGING_ORIGIN', staging], ['SF_PRODUCTION_ORIGIN', production]].filter(([, v]) => v === '').map(([k]) => k);
  if (missing.length > 0) {
    console.error(`Configuracao ausente: ${missing.join(', ')}. Defina no ambiente ou em apps/mobile/.env.private (modelo: ota.env.example).`);
    process.exit(2);
  }
  return { staging, production };
}
