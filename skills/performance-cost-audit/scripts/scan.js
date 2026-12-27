#!/usr/bin/env node
// Look through a repo's tracked files for weight (big and copied files) and for places worth reading
// (leads), and estimate what a full run of this skill would cost. It prints places, never file contents.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const HELP = `Usage: node scan.js [--root <repo>] [--dist <build folder>] [--json <out.json>] [--backend]
  [--price-cache-read <n> --price-cache-write <n> --price-output <n>]
  --backend  the estimate is for a repo that owns its server and database (6 helpers, not 4)
  --price-*  your model's price per million tokens; with all three, the estimate shows money too`;

// The one real run the estimate is scaled from, in millions of tokens.
const REFERENCE = { helpers: 4, lines: 304000, cacheRead: 10.2, cacheWrite: 1.4, output: 0.08, minutes: 14 };
const TOP = 20;
const LEADS_SHOWN = 10;
const MAX_TEXT = 1000 * 1000;

const KINDS = {
  images: /\.(png|jpe?g|gif|webp|avif|heic|bmp|tiff?|svg|ico)$/i,
  fonts: /\.(ttf|otf|woff2?|eot)$/i,
  media: /\.(mp4|mov|webm|m4v|mp3|wav|m4a|ogg|aac|flac)$/i,
  data: /\.(json|jsonl|ndjson|geojson|csv|tsv|xml|sqlite3?|db|bin|dat|pdf|zip|gz)$/i,
};
const SOURCE = /\.([cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|cs|php|dart|vue|svelte|astro|sql|c|cc|cpp|h|m|mm|ex|exs|scala)$/i;
const CONFIG = /\.(ya?ml|json|toml)$/i;

// Docs never reach a user, so their pictures are not weight.
const SKIP_DIR = /(^|\/)(docs?|node_modules|vendor|third_party|Pods|generated|__generated__|dist|build|tests?|__tests__|__mocks__|__snapshots__|spec|e2e|fixtures)\//;
const SKIP_FILE = new RegExp([
  '\\.(test|spec)\\.[cm]?[jt]sx?$', '_test\\.(go|py)$', '(^|/)test_[^/]*\\.py$', '_spec\\.rb$', 'Tests?\\.(java|kt|cs|php|swift)$',
  '\\.min\\.(js|css)$', '\\.generated\\.', '\\.d\\.ts$',
  '(^|/)(package-lock\\.json|npm-shrinkwrap\\.json|yarn\\.lock|pnpm-lock\\.yaml|Gemfile\\.lock|Cargo\\.lock|poetry\\.lock|composer\\.lock|Podfile\\.lock|go\\.sum)$',
].join('|'));
// Helper scripts run on a developer's machine: a slow loop there is not one a user waits for.
const HELPER_DIR = /(^|\/)(scripts|bin|tools)\//;
const skipped = (p) => SKIP_DIR.test(p) || SKIP_FILE.test(p);
// Test code still counts as lines a helper may read.
const counted = (p) => SOURCE.test(p) && !/(^|\/)(node_modules|vendor|third_party|Pods)\//.test(p) && !/\.min\.js$/.test(p);

// Blank out comments and strings, keeping the lines, so a word in a sentence is not a lead.
function codeOnly(text, hashComments) {
  const re = hashComments
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*/g
    : /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
  return text.replace(re, (m) => m.replace(/[^\n]/g, ' '));
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

// Where the bracket that opens at "from" closes.
function closing(code, from, open, close) {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    if (code[i] === open) depth++;
    else if (code[i] === close && --depth === 0) return i;
  }
  return -1;
}

// An await in the body of a for or while loop, or of an async forEach. "for await" is not one.
function awaitsInBraces(code) {
  const found = new Set();
  for (const m of code.matchAll(/(?<![.\w$])(?:for|while)\s*\(|\.forEach\s*\(\s*async\b/g)) {
    let start;
    let end;
    if (m[0].startsWith('.')) {
      start = m.index + m[0].length;
      end = closing(code, code.indexOf('(', m.index), '(', ')');
    } else {
      const head = closing(code, m.index + m[0].length - 1, '(', ')');
      if (head < 0) continue;
      start = head + 1;
      const brace = code.slice(start).match(/^\s*\{/);
      end = brace ? closing(code, start + brace[0].length - 1, '{', '}') : code.indexOf(';', start);
    }
    if (end < 0) end = code.length;
    const inside = code.slice(start, end).search(/(?<![.\w$])await\b/);
    if (inside >= 0) found.add(lineAt(code, start + inside));
  }
  return [...found];
}

function awaitsInIndent(code) {
  const found = new Set();
  const lines = code.split('\n');
  lines.forEach((line, i) => {
    const loop = line.match(/^(\s*)(for|while)\b.*:\s*$/);
    if (!loop) return;
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) continue;
      if (lines[j].match(/^\s*/)[0].length <= loop[1].length) break;
      if (/\bawait\b/.test(lines[j])) { found.add(j + 1); break; }
    }
  });
  return [...found];
}

const linesMatching = (text, re) =>
  text.split('\n').flatMap((line, i) => (re.test(line) ? [i + 1] : []));

const LEADS = {
  polling: 'Polling and schedules',
  selectAll: 'Reads every column (select *)',
  awaitInLoop: 'await inside a loop',
  noLimit: 'A list read with no filter or limit',
  consoleLog: 'console output in shipped code',
};

function leadsIn(file, text) {
  const out = Object.fromEntries(Object.keys(LEADS).map((k) => [k, []]));
  if (CONFIG.test(file)) {
    out.polling = linesMatching(text, /^\s*-?\s*cron:\s*\S|"(crons?|schedule)"\s*:/);
    return out;
  }
  if (!SOURCE.test(file)) return out;
  const python = /\.py$/i.test(file);
  const code = codeOnly(text, /\.(py|rb)$/i.test(file));
  out.polling = linesMatching(code, /\bsetInterval\s*\(|\brefetchInterval\b|\bpollInterval\b|\bcron\.schedule\s*\(|@(Cron|Scheduled)\s*\(/);
  // The query sits inside a string, so read the raw text and drop comment lines.
  const raw = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/^\s*(\/\/|#|--|\*).*$/gm, '');
  out.selectAll = linesMatching(raw, /\bselect\s+\*\s+from\b|\.select\(\s*(['"`])\*\1/i);
  const helper = HELPER_DIR.test(file);
  if (helper) out.awaitInLoop = [];
  else if (python) out.awaitInLoop = awaitsInIndent(code);
  else if (/\.([cm]?[jt]sx?|vue|svelte|astro|dart)$/i.test(file)) out.awaitInLoop = awaitsInBraces(code);
  out.noLimit = linesMatching(code, /\.(findMany|findAll)\s*\(\s*(\{\s*\})?\s*\)/);
  if (!helper) out.consoleLog = linesMatching(code, /(?<![.\w$])console\.(log|debug|info)\s*\(/);
  return out;
}

const bySize = (a, b) => b.bytes - a.bytes || (a.path < b.path ? -1 : 1);

function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p, base);
    return e.isFile() ? [{ path: path.relative(base, p), bytes: fs.statSync(p).size }] : [];
  });
}

function scan(root, dist) {
  let listed;
  try {
    listed = execFileSync('git', ['-C', root, 'ls-files', '-z'], {
      encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    }).split('\0').filter(Boolean);
  } catch {
    throw new Error(`${root} is not a git repository`);
  }
  const files = Object.fromEntries(Object.keys(KINDS).map((k) => [k, []]));
  const leads = Object.fromEntries(Object.keys(LEADS).map((k) => [k, []]));
  const hashes = new Map();
  let sourceLines = 0;
  for (const p of listed) {
    const kind = Object.keys(KINDS).find((k) => KINDS[k].test(p));
    const wanted = !skipped(p);
    if (!counted(p) && !(wanted && (kind || CONFIG.test(p)))) continue;
    const full = path.join(root, p);
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; } // deleted but still in the index
    if (!stat.isFile()) continue;
    if (wanted && kind) {
      files[kind].push({ path: p, bytes: stat.size });
      if (stat.size) {
        const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        if (!hashes.has(hash)) hashes.set(hash, []);
        hashes.get(hash).push({ path: p, bytes: stat.size });
      }
    }
    if (stat.size > MAX_TEXT || !(SOURCE.test(p) || CONFIG.test(p))) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (counted(p)) sourceLines += text.split('\n').length - (text.endsWith('\n') || !text ? 1 : 0);
    if (!wanted) continue;
    for (const [k, lines] of Object.entries(leadsIn(p, text))) for (const line of lines) leads[k].push(`${p}:${line}`);
  }
  const totals = {};
  for (const [k, list] of Object.entries(files)) {
    totals[k] = { count: list.length, bytes: list.reduce((n, f) => n + f.bytes, 0) };
    files[k] = list.sort(bySize).slice(0, TOP);
  }
  const duplicates = [...hashes.values()].filter((l) => l.length > 1)
    .map((l) => ({ bytes: l[0].bytes, wasted: l[0].bytes * (l.length - 1), paths: l.map((f) => f.path).sort() }))
    .sort((a, b) => b.wasted - a.wasted || (a.paths[0] < b.paths[0] ? -1 : 1));
  let build = null;
  if (dist) {
    if (!fs.existsSync(dist) || !fs.statSync(dist).isDirectory()) throw new Error(`${dist} is not a folder`);
    const all = walk(dist);
    build = { count: all.length, bytes: all.reduce((n, f) => n + f.bytes, 0), biggest: all.sort(bySize).slice(0, TOP) };
  }
  return { totals, files, duplicates, build, leads, sourceLines };
}

function estimate(backend, prices) {
  const helpers = backend ? 6 : 4;
  const share = helpers / REFERENCE.helpers;
  const round = (x) => Number(x.toPrecision(2));
  const millions = round((REFERENCE.cacheRead + REFERENCE.cacheWrite + REFERENCE.output) * share);
  const money = prices
    ? round((REFERENCE.cacheRead * prices.cacheRead + REFERENCE.cacheWrite * prices.cacheWrite + REFERENCE.output * prices.output) * share)
    : null;
  return { helpers, millions, minutes: REFERENCE.minutes, money };
}

function size(bytes) {
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${bytes} B`;
}

// A file name is data: a control character in it must not reach the terminal.
const safe = (s) => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');

function render(r) {
  const out = ['Sizes: 1 KB = 1,000 bytes, 1 MB = 1,000,000 bytes. Docs, tests, vendor, generated and lock files are left out.'];
  for (const [kind, list] of Object.entries(r.files)) {
    const t = r.totals[kind];
    out.push('', `Biggest ${kind} (${t.count} files, ${size(t.bytes)} in all)`);
    for (const f of list) out.push(`  ${size(f.bytes).padStart(9)}  ${safe(f.path)}`);
  }
  const wasted = r.duplicates.reduce((n, d) => n + d.wasted, 0);
  out.push('', `Exact copies: ${r.duplicates.length} sets, ${size(wasted)} wasted`);
  for (const d of r.duplicates.slice(0, TOP)) out.push(`  ${size(d.wasted)} wasted: ${d.paths.map(safe).join(' = ')}`);
  if (r.build) {
    out.push('', `Build folder (${r.build.count} files, ${size(r.build.bytes)} in all)`);
    for (const f of r.build.biggest) out.push(`  ${size(f.bytes).padStart(9)}  ${safe(f.path)}`);
  }
  out.push('', 'LEADS (leads, not findings: read the code before you say anything)');
  for (const [key, title] of Object.entries(LEADS)) {
    const list = r.leads[key];
    out.push(`  ${title}: ${list.length}`);
    for (const place of list.slice(0, LEADS_SHOWN)) out.push(`    ${safe(place)}`);
    if (list.length > LEADS_SHOWN) out.push(`    and ${list.length - LEADS_SHOWN} more (see --json)`);
  }
  const e = r.estimate;
  out.push('', `Full run estimate: about ${e.millions} million tokens with ${e.helpers} helpers, about ${e.minutes} minutes.`,
    '  Most of it is cached re-reads, which cost much less than new tokens.',
    `  Scaled from one real run: 4 helpers, about ${REFERENCE.lines.toLocaleString('en-US')} tracked source lines, tests included.`,
    `  This repo has ${r.sourceLines.toLocaleString('en-US')}. It is an estimate from one run and leaves out the lead's own tokens.`);
  if (e.money !== null) out.push(`  At the prices you passed: about ${e.money} (in the currency of those prices).`);
  return out.join('\n');
}

function readPrices(values) {
  const raw = [values['price-cache-read'], values['price-cache-write'], values['price-output']];
  if (raw.every((v) => v === undefined)) return null;
  const [cacheRead, cacheWrite, output] = raw.map(Number);
  if (![cacheRead, cacheWrite, output].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new Error('give all three prices as numbers: --price-cache-read, --price-cache-write, --price-output');
  }
  return { cacheRead, cacheWrite, output };
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string', default: '.' }, dist: { type: 'string' }, json: { type: 'string' }, backend: { type: 'boolean' },
      'price-cache-read': { type: 'string' }, 'price-cache-write': { type: 'string' }, 'price-output': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(HELP);
  const prices = readPrices(values);
  const result = { ...scan(values.root, values.dist), estimate: estimate(values.backend, prices) };
  console.log(render(result));
  if (values.json) fs.writeFileSync(values.json, `${JSON.stringify(result, null, 2)}\n`);
}

module.exports = { codeOnly, leadsIn, scan, estimate, render };

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`scan: ${e.message}`); process.exit(1); }
}
