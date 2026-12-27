#!/usr/bin/env node
// Summarise the calls an app made (a HAR file or a plain list) without ever printing a header, body,
// cookie, user name or query value.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');

const HELP = `Usage: node requests.js <file.har | list.json> [--json <out.json>]
  list.json is [{"method", "url", "ms", "bytes", "start"}], "status" optional.
  Prints counts, bytes, time, repeats, N+1 leads, the slowest, the biggest and failures.
  Headers, bodies, cookies and query values are never printed or saved.
  "call 7" is the 7th call in the file: look there for the full address of a masked one.`;

const BIG_IMAGE = 200 * 1000;
const TOP = 10;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (s) => /^\d+$/.test(s) || UUID.test(s) || /^[0-9a-f]{16,}$/i.test(s);
const looksSecret = (s) =>
  /^eyJ/.test(s) || (s.length >= 16 && /\d/.test(s) && /[a-z]/i.test(s) && !/\.[a-z0-9]{2,5}$/i.test(s)) || s.length > 60;

// A path can carry an id, an email or a token: none of them is shown.
function maskSegment(segment) {
  let s = segment;
  try { s = decodeURIComponent(segment); } catch { return ':token'; }
  if (isId(s)) return ':id';
  if (s.includes('@')) return ':email';
  const stem = s.replace(/\.[a-z0-9]{2,5}$/i, '');
  if (isId(stem)) return `:id${s.slice(stem.length)}`;
  if (looksSecret(s) || (stem.length >= 24 && /\d/.test(stem) && /[a-z]/i.test(stem))) return ':token';
  return segment;
}

// Names only, and only when the part really is "name=value": a bare "?abc123" may be the secret itself.
function paramNames(search) {
  return search.slice(1).split('&').filter(Boolean).map((pair) => {
    const eq = pair.indexOf('=');
    const name = eq > 0 ? pair.slice(0, eq) : '';
    return /^[\w.\-[\]]{1,40}$/.test(name) && !looksSecret(name) ? name : ':param';
  });
}

function readUrl(raw) {
  let u;
  try { u = new URL(String(raw), 'http://no-host.invalid'); } catch {
    return { key: String(raw), host: '(unreadable)', path: '', shown: '(unreadable url)' };
  }
  if (!/^(https?|wss?):$/.test(u.protocol)) {
    return { key: String(raw), host: `(${u.protocol.slice(0, -1)})`, path: '', shown: `(${u.protocol.slice(0, -1)} url)` };
  }
  u.hash = '';
  const host = u.hostname === 'no-host.invalid' ? '(no host)' : u.host;
  const path = u.pathname.split('/').map(maskSegment).join('/');
  const names = paramNames(u.search);
  return { key: u.href, host, path, shown: `${host}${path}${names.length ? `?${names.join('&')}` : ''}` };
}

const cleanMethod = (m) => (/^[A-Za-z]{1,10}$/.test(m ?? '') ? m.toUpperCase() : 'GET');
const startOf = (v) => (typeof v === 'number' ? num(v) : typeof v === 'string' ? num(Date.parse(v)) : null);

function fromHarEntry(e) {
  const res = e.response ?? {};
  let bytes = num(res._transferSize);
  if (bytes === null && num(res.bodySize) !== null) bytes = res.bodySize + (num(res.headersSize) ?? 0);
  return {
    method: e.request?.method, url: e.request?.url, ms: num(e.time), bytes, start: startOf(e.startedDateTime),
    status: num(res.status), image: /^image\//i.test(res.content?.mimeType ?? ''),
  };
}

function fromListItem(e) {
  return {
    method: e.method, url: e.url, ms: num(e.ms), bytes: num(e.bytes), start: startOf(e.start),
    status: num(e.status), image: false,
  };
}

function parseInput(data) {
  let raw;
  if (Array.isArray(data)) raw = data.map((e) => fromListItem(e ?? {}));
  else if (Array.isArray(data?.log?.entries)) raw = data.log.entries.map((e) => fromHarEntry(e ?? {}));
  else throw new Error('not a HAR file or a list of calls');
  // "n" is the call's place in the file: the way back to a call whose id is masked.
  return raw.map((e, i) => ({ ...e, n: i + 1 })).filter((e) => e.url).map((e) => {
    const url = readUrl(e.url);
    const image = e.image || /\.(png|jpe?g|gif|webp|avif|heic|bmp|tiff?|svg)$/i.test(url.path);
    return { ...url, n: e.n, method: cleanMethod(e.method), ms: e.ms, bytes: e.bytes, start: e.start, status: e.status, image };
  });
}

function group(list, keyOf) {
  const groups = new Map();
  for (const x of list) {
    const k = keyOf(x);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  return [...groups.values()];
}

const sum = (list, key) => list.reduce((n, x) => n + (x[key] ?? 0), 0);
const byCount = (a, b) => b.count - a.count || (a.url < b.url ? -1 : 1);
const unknown = (list) => list.filter((x) => x.bytes === null).length;

function analyse(calls) {
  const timed = calls.filter((c) => c.start !== null);
  const wallMs = timed.length
    ? timed.reduce((m, c) => Math.max(m, c.start + (c.ms ?? 0)), 0) - timed.reduce((m, c) => Math.min(m, c.start), Infinity)
    : null;
  const same = group(calls, (c) => hash(`${c.method} ${c.key}`));
  const row = (list) => ({ count: list.length, method: list[0].method, url: list[0].shown, bytes: sum(list, 'bytes'), sizeUnknown: unknown(list) });
  const one = (c) => ({ n: c.n, method: c.method, url: c.shown, ms: c.ms, bytes: c.bytes, status: c.status });
  const failed = (c) => c.status !== null && (c.status === 0 || c.status >= 400);
  return {
    count: calls.length,
    bytes: sum(calls, 'bytes'),
    sizeUnknown: unknown(calls),
    wallMs,
    withoutStart: calls.length - timed.length,
    hosts: group(calls, (c) => c.host).map((l) => ({ url: l[0].host, ...{ count: l.length, bytes: sum(l, 'bytes'), sizeUnknown: unknown(l) } })).sort(byCount),
    repeats: same.filter((l) => l.length > 1).map(row).sort(byCount),
    // Pictures with ids for names are files, not one query per row.
    sameShape: group(calls.filter((c) => !c.image), (c) => `${c.method} ${c.host}${c.path}`)
      .filter((l) => l[0].path.includes(':id') && new Set(l.map((c) => c.key.split('?')[0])).size > 1)
      .map((l) => ({ count: l.length, method: l[0].method, url: `${l[0].host}${l[0].path}` })).sort(byCount),
    slowest: calls.filter((c) => c.ms !== null).sort((a, b) => b.ms - a.ms).slice(0, TOP).map(one),
    biggest: calls.filter((c) => c.bytes !== null).sort((a, b) => b.bytes - a.bytes).slice(0, TOP).map(one),
    bigImages: calls.filter((c) => c.image && c.bytes > BIG_IMAGE).sort((a, b) => b.bytes - a.bytes).map(one),
    clientErrors: group(calls.filter((c) => c.status >= 400 && c.status < 500), (c) => `${c.status} ${c.method} ${c.shown}`)
      .map((l) => ({ count: l.length, status: l[0].status, method: l[0].method, url: l[0].shown })).sort(byCount),
    repeatedFailures: same.map((l) => l.filter(failed)).filter((l) => l.length > 1)
      .map((l) => ({ count: l.length, status: l[0].status, method: l[0].method, url: l[0].shown })).sort(byCount),
  };
}

function size(bytes) {
  if (bytes === null) return 'size unknown';
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${bytes} B`;
}
const time = (ms) => (ms === null ? 'time unknown' : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
const total = (bytes, missing) => (missing ? `${size(bytes)} (+ ${missing} of size unknown)` : size(bytes));

function render(r) {
  const out = [
    `Calls: ${r.count} (counted in this one trace)`,
    `Bytes on the wire: ${total(r.bytes, r.sizeUnknown)}`,
    `Wall time: ${time(r.wallMs)}${r.withoutStart && r.wallMs !== null ? ` (${r.withoutStart} calls had no start time)` : ''}`,
  ];
  const section = (title, list, line, max = 20) => {
    out.push('', `${title}: ${list.length || 'none'}`);
    for (const x of list.slice(0, max)) out.push(`  ${line(x)}`);
    if (list.length > max) out.push(`  and ${list.length - max} more (see --json)`);
  };
  const call = (x) => `${time(x.ms)}  ${size(x.bytes)}  ${x.method} ${x.url}  (call ${x.n})`;
  section('Hosts', r.hosts, (x) => `${x.count} x  ${total(x.bytes, x.sizeUnknown)}  ${x.url}`);
  section('Exact repeats (same method and url)', r.repeats,
    (x) => `${x.count} x  ${x.method} ${x.url}${x.method === 'GET' ? '' : '  (bodies not compared)'}`);
  section('Same path, different ids (N+1 lead)', r.sameShape, (x) => `${x.count} x  ${x.method} ${x.url}`);
  section('Slowest', r.slowest, call);
  section('Biggest', r.biggest, call);
  section('Images over 200 KB', r.bigImages, call);
  section('4xx answers', r.clientErrors, (x) => `${x.count} x  ${x.status}  ${x.method} ${x.url}`);
  section('Repeated failures', r.repeatedFailures, (x) => `${x.count} x  ${x.status}  ${x.method} ${x.url}`);
  return out.join('\n');
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, options: { json: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) return console.log(HELP);
  if (positionals.length !== 1) throw new Error('give one HAR or list file (see --help)');
  const text = fs.readFileSync(positionals[0], 'utf8').replace(/^\uFEFF/, '');
  let data;
  // The parser's own message quotes the file, which may hold a token: never pass it on.
  try { data = JSON.parse(text); } catch { throw new Error('the file is not valid JSON'); }
  const result = analyse(parseInput(data));
  console.log(render(result));
  if (values.json) fs.writeFileSync(values.json, `${JSON.stringify(result, null, 2)}\n`);
}

module.exports = { readUrl, parseInput, analyse, render };

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`requests: ${e.message}`); process.exit(1); }
}
