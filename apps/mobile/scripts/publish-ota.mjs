// Common OTA publication (called only by publish-ota-staging.mjs / publish-ota-production.mjs). Exports the bundle once, with a
// clean cache, refuses to publish when the package variant does not match the channel (ota-guard.js), and uploads exactly the
// checked export (--input-dir --skip-bundler), never a second build.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadServerOrigins } from './private-config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { otaProblems } = createRequire(import.meta.url)('../ota-guard.js');

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

export function publishOta(channel, env, message) {
  if (message === undefined || message.trim() === '') {
    console.error(`Informe a mensagem do update: node scripts/publish-ota-${channel}.mjs "<o que mudou>"`);
    process.exit(2);
  }
  // No Windows o npx exige shell: argumentos com espaco precisam de aspas, senao a mensagem vira varios argumentos.
  const win = process.platform === 'win32';
  const run = (args, capture = false) => {
    const argv = win ? args.map((a) => (/[\s()+&|<>^]/.test(a) ? `"${a.replace(/"/g, '')}"` : a)) : args;
    const result = spawnSync('npx', argv, { env, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', shell: win, cwd: root, encoding: 'utf8' });
    if (result.status !== 0) {
      console.error(`Falhou: npx ${args.join(' ')}`);
      process.exit(result.status ?? 1);
    }
    return result.stdout ?? '';
  };

  // Relative to the project (what `eas update --input-dir` expects); emptied first so no older bundle is checked or sent.
  const out = `dist/ota-${channel}`;
  rmSync(join(root, out), { recursive: true, force: true });
  run(['expo', 'export', '--platform', 'android', '--output-dir', out, '--clear']);
  const printed = run(['expo', 'config', '--type', 'public', '--json'], true);
  const config = JSON.parse(printed.slice(printed.indexOf('{')));
  const bundles = [...files(join(root, out))].filter((f) => /\.(hbc|js)$/.test(f) && f.includes('android')).map((f) => readFileSync(f));
  const problems = otaProblems(channel, config, bundles, loadServerOrigins());
  if (problems.length > 0) {
    console.error(`Publicacao RECUSADA no canal ${channel}:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`Pacote conferido para o canal ${channel}: ${config.name} ${config.version} (${config.android.package}).`);
  if (process.env.SF_OTA_DRY_RUN === '1') {
    console.log('SF_OTA_DRY_RUN=1: nada foi publicado.');
    return;
  }
  run(['eas-cli', 'update', '--branch', channel, '--platform', 'android', '--input-dir', out, '--skip-bundler', '--message', message, '--environment', channel === 'production' ? 'production' : 'preview', '--non-interactive']);
}
