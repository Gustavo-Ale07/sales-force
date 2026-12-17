#!/usr/bin/env node
// Public-repository safety gate (docs/public-repo-policy.md). Fails the CI when a tracked file carries a secret or
// data of the first customer's installation. Prints rule + file + line, NEVER the matched value.
//
//   node scripts/check-public-safety.mjs            -> scans every tracked file
//   node scripts/check-public-safety.mjs --staged   -> scans only the added lines of the staged diff
//
// Private terms (names, hosts, domains of an installation) live OUTSIDE the repository: put one regex-free,
// case-insensitive term per line in the file named by SF_PRIVATE_TERMS_FILE (default: ./private/blocked-terms.txt,
// git-ignored). In CI the same list can come from the secret SF_PRIVATE_TERMS (newline separated).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const staged = process.argv.includes('--staged');
const SKIP_FILE = /(\.(png|jpe?g|gif|webp|ico|woff2?|ttf|apk|aab|zip|pdf|xlsx|lock)$|(^|\/)pnpm-lock\.yaml$|^docs\/blueprint\.html$)/i;
// Public/placeholder values that are fine anywhere (well-known test documents, reserved example domains).
const FAKE_TAX_IDS = new Set(['11222333000181', '12345678000195', '12345678000190', '00000000000191', '11111111000111', '52998224725', '11144477735', '39053344705', '12345678909', '12345678901', '11111111111', '00000000000']);
const SAFE_EMAIL_DOMAIN = /^(?:[\d.]+|(?:[a-z0-9-]+\.)*(?:example|test|invalid|local|internal|localhost)|(?:[a-z0-9-]+\.)*example\.(?:com|org|net)|(?:exemplo|empresa|alfa|beta|teste|b|x|y)\.(?:com|co|c|com\.br))$/i;

const rules = [
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'AWS/GCP/GitHub/Slack/npm/Expo token', re: /\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{32,})\b/ },
  { name: 'JWT-shaped token', re: /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/, allow: /(^|\/)(mask-error-message)\.test\.ts$/ },
  { name: 'credential inside a URL', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"`${}<>]{2,}:(?!REPLACE|CHANGE|USER|PASSWORD|PASS|SENHA|xxx|\*\*\*|<|\$|\{)[^\s/@'"`${}<>]{6,}@[^\s'"`]+/i, allow: /(\.example$|\.test\.[tj]sx?$|^deploy\/README|^docs\/)/ },
  { name: 'secret literal assigned in a script/config', re: /\b(?:client_secret|CLIENT_SECRET|X-Token|xtoken|api[_-]?key|API_KEY|PASSWORD|SECRET)\b\s*[:=]\s*['"][A-Za-z0-9+/_=.-]{16,}['"]/, allow: /(\.sql$|\.test\.[tj]sx?$|\.example$)/ },
  { name: 'real-looking CNPJ/CPF (valid check digits, not a known fake)', check: (line) => taxIds(line) },
  { name: 'e-mail of a real domain', check: (line) => emails(line) },
  { name: 'public IPv4 address', re: /\b(?!(?:10|127|0|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254|203\.0\.113|198\.51\.100|192\.0\.2)\.)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b(?!\.\d)/, allow: /(\.test\.[tj]sx?$|pnpm-lock|package\.json$|^docs\/blueprint\/)/ , skipIf: (line) => /\b(version|v?\d+\.\d+\.\d+\.\d+\s*(?:[-,]|$)|nginx|node:|uuid)\b/i.test(line) && !/\b(host|ip|ssh|@)\b/i.test(line) },
];

function digitsOnly(value) {
  return value.replace(/\D/g, '');
}
function cnpjValid(d) {
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const calc = (len) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((a, x, i) => a + x * Number(d[i]), 0) % 11;
    return s < 2 ? 0 : 11 - s;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}
function cpfValid(d) {
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const calc = (len) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += Number(d[i]) * (len + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}
function taxIds(line) {
  // Only formatted documents (dots/dash/slash) count: bare digit runs are too ambiguous (ids, timestamps, codes).
  for (const m of line.matchAll(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g)) {
    const d = digitsOnly(m[0]);
    if (FAKE_TAX_IDS.has(d)) continue;
    if (cnpjValid(d) || cpfValid(d)) return true;
  }
  return false;
}
function emails(line) {
  for (const m of line.matchAll(/\b[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\b/g)) {
    const domain = m[1];
    if (/\.(png|jpe?g|svg|webp|gif|css|js|ts|tsx|json|mjs)$/i.test(domain)) continue; // "icon@2x.png"
    if (/[A-Z]/.test(domain) && !/^[A-Z.]+$/.test(domain)) continue; // code like "@sales.orderTopCode"
    if (!/\.(?:[a-z]{2,3})$/i.test(domain)) continue; // TLD longer than 3 letters or digits: code, not an address
    if (/^(?:github\.com|[\d.]+x|(?:[a-z0-9-]+\.)*example\.sankhyacloud\.com\.br|api\.sandbox\.sankhya\.com\.br|demo\.salesforce\.local\.evil\.com)$/i.test(domain)) continue;
    if (!SAFE_EMAIL_DOMAIN.test(domain) && !/^(users\.noreply\.github\.com|anthropic\.com)$/i.test(domain)) return true;
  }
  return false;
}

function privateTerms() {
  const file = process.env.SF_PRIVATE_TERMS_FILE ?? 'private/blocked-terms.txt';
  const fromFile = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const fromEnv = process.env.SF_PRIVATE_TERMS ?? '';
  return `${fromFile}\n${fromEnv}`
    .split('\n')
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term.length >= 4 && !term.startsWith('#'));
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
}

const terms = privateTerms();
if (process.argv.includes('--require-terms') && terms.length === 0) {
  console.error('check-public-safety: --require-terms was given but no private-terms list is loaded (SF_PRIVATE_TERMS / SF_PRIVATE_TERMS_FILE).');
  process.exit(1);
}
const findings = [];

function scanLine(file, lineNo, text) {
  if (text.length > 4000) return;
  const lower = text.toLowerCase();
  for (const term of terms) if (lower.includes(term)) findings.push([`private term (list outside the repository)`, file, lineNo]);
  for (const rule of rules) {
    if (rule.only && !rule.only.test(file)) continue;
    if (rule.allow && rule.allow.test(file) && rule.name !== 'public IPv4 address') continue;
    if (rule.name === 'public IPv4 address' && rule.allow?.test(file)) continue;
    const hit = rule.check ? rule.check(text) : rule.re.test(text);
    if (!hit) continue;
    if (rule.allow?.test(text) && rule.only) continue;
    if (rule.skipIf?.(text)) continue;
    findings.push([rule.name, file, lineNo]);
  }
}

if (staged) {
  let file = '';
  let lineNo = 0;
  for (const line of git(['diff', '--cached', '-U0', '--no-color']).split('\n')) {
    if (line.startsWith('+++ b/')) file = line.slice(6);
    else if (line.startsWith('@@')) lineNo = Number(/\+(\d+)/.exec(line)?.[1] ?? 0) - 1;
    else if (line.startsWith('+') && !line.startsWith('+++')) {
      lineNo += 1;
      if (!SKIP_FILE.test(file) && file !== 'scripts/check-public-safety.mjs') scanLine(file, lineNo, line.slice(1));
    }
  }
} else {
  for (const file of git(['ls-files']).split('\n').filter(Boolean)) {
    if (SKIP_FILE.test(file) || file === 'scripts/check-public-safety.mjs' || !existsSync(file)) continue;
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue;
    text.split('\n').forEach((line, index) => scanLine(file, index + 1, line));
  }
}

// Files that must never be tracked, whatever their content.
for (const file of git(['ls-files']).split('\n').filter(Boolean)) {
  if (/(^|\/)\.env(\..+)?$/.test(file) && !/\.example$/.test(file)) findings.push(['environment file tracked', file, 0]);
  if (/(^|\/)(\.claude\/work|docs\/design|private)\//.test(file)) findings.push(['private folder tracked', file, 0]);
  // The text rules cannot see inside these: a screenshot or an export can carry anything.
  if (/\.(png|jpe?g|gif|webp|pdf|xlsx?|docx?|csv)$/i.test(file) && !/^apps\/(web\/public\/brand|web\/src\/assets|mobile\/assets)\//.test(file)) findings.push(['image or spreadsheet outside the app asset folders', file, 0]);
  if (/\.(pem|p12|jks|keystore|pfx)$/i.test(file) || /(^|\/)(id_rsa|id_ed25519)$/.test(file)) findings.push(['key material tracked', file, 0]);
}

if (findings.length > 0) {
  const unique = [...new Map(findings.map((f) => [f.join('|'), f])).values()];
  console.error(`check-public-safety: ${unique.length} finding(s). Values are never printed; see docs/public-repo-policy.md.`);
  for (const [rule, file, line] of unique.slice(0, 200)) console.error(`  - ${rule}: ${file}${line ? `:${line}` : ''}`);
  if (unique.length > 200) console.error(`  ... and ${unique.length - 200} more`);
  process.exit(1);
}
console.log(`check-public-safety: clean (${staged ? 'staged diff' : 'all tracked files'}${terms.length > 0 ? `, ${terms.length} private terms` : ', no private-terms list loaded'}).`);
