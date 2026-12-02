#!/usr/bin/env node
/**
 * Plan a delta pass: for each area of the last map, say whether this run skips it, checks only what changed, or
 * re-reads it in full, old code included. The point is to spend tokens where the code moved, and never read the same
 * unchanged code again.
 *
 *   node area-plan.js --records <folder> [--end <commit>] [--budget <n>] [--json]
 *
 * - Areas: <records>/areas.json (see ../references/delta.md for its shape). The range starts at its lastRun.commit
 *   and ends at --end (default origin/HEAD, else HEAD).
 * - Per area: lines changed in the range, against the area's size at the end commit.
 * - skip: nothing changed. delta: the changed lines and what they call or are called by. full: the whole area.
 * - full when a lot changed (thresholds below), unless the area was read in full in the last 28 days and less than
 *   half of it changed. At most --budget full areas a run (default 2), riskiest first; the rest are deferred.
 * - Guard files: a dropped finding names the guard that stops it. A change to that file brings the finding back.
 * - Unmapped: changed files that belong to no area. The map is out of date for them. Docs, images, tests and lock
 *   files never count; the ledger's "ignore" patterns add the repo's own (agent tooling, plans).
 * - Full pass due: the reasons a whole new pass beats more delta passes.
 * Run it from the repo root. It only reads.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
// Never attack surface: lock files, build output, docs, images and tests. A repo adds its own in the ledger's "ignore".
const IGNORE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|go\.sum|Podfile\.lock|composer\.lock|Gemfile\.lock)$|(^|\/)(node_modules|vendor|dist|build|__tests__|__snapshots__)\/|\.(md|mdx|txt|png|jpe?g|gif|svg|webp|ico|snap)$|\.(test|spec)\.[a-z]+$/;

const DEFAULTS = {
  shareFull: 0.25, // a quarter of the area changed
  linesFull: 400, // or this many lines, whatever the area's size
  shareFullHighRisk: 0.1, // a lower bar where the area holds a trust boundary, a state owner or an invariant
  recentDays: 28, // an area read in full this recently is not read again ...
  recentShareOverride: 0.5, // ... unless at least half of it changed
  budget: 2,
  fullPassDays: 90,
  fullPassAreaShare: 0.4, // this share of areas changed a lot since the last full pass
  unmappedFiles: 10,
  unmappedLines: 1000,
};

/** A path pattern: a folder ending in "/", a glob with "*" or "**", or an exact file. */
function matcher(pattern) {
  if (pattern.endsWith('/')) return (f) => f.startsWith(pattern);
  if (!pattern.includes('*')) return (f) => f === pattern;
  const re = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '(?:.*/)?');
  const rx = new RegExp(`^${re}$`);
  return (f) => rx.test(f);
}

const inArea = (area) => {
  const tests = (area.paths ?? []).map(matcher);
  return (f) => tests.some((t) => t(f));
};

const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;

/** Pure: one area's route for this run. */
function classify(a, t = DEFAULTS) {
  const share = a.sizeLines > 0 ? a.changedLines / a.sizeLines : a.changedLines > 0 ? 1 : 0;
  const reasons = [];
  if (a.changedLines === 0 && a.guardsTouched.length === 0) return { route: 'skip', share, reasons };
  const high = a.risk === 'high';
  if (share >= t.shareFull) reasons.push(`${Math.round(share * 100)}% of the area changed`);
  else if (a.changedLines >= t.linesFull) reasons.push(`${a.changedLines} lines changed`);
  else if (high && share >= t.shareFullHighRisk) reasons.push(`${Math.round(share * 100)}% of a high-risk area changed`);
  let route = reasons.length ? 'full' : 'delta';
  const recent = a.lastFullReadDate && a.today && days(a.lastFullReadDate, a.today) < t.recentDays;
  if (route === 'full' && recent && share < t.recentShareOverride) {
    route = 'delta';
    reasons.push(`read in full ${Math.floor(days(a.lastFullReadDate, a.today))} days ago, so only the changes`);
  }
  if (a.guardsTouched.length) reasons.push(`guard changed: ${a.guardsTouched.join(', ')}`);
  return { route, share, reasons };
}

/** Pure: keep at most `budget` full areas, riskiest and most changed first; the rest become delta, deferred. */
function applyBudget(rows, budget = DEFAULTS.budget) {
  const rank = { high: 0, medium: 1, low: 2 };
  const full = rows
    .filter((r) => r.route === 'full')
    .sort((x, y) => (rank[x.risk] ?? 1) - (rank[y.risk] ?? 1) || y.share - x.share);
  const keep = new Set(full.slice(0, budget).map((r) => r.name));
  return rows.map((r) =>
    r.route === 'full' && !keep.has(r.name)
      ? { ...r, route: 'delta', deferred: true, reasons: [...r.reasons, 'full read deferred: over this run\'s budget'] }
      : r,
  );
}

/** Pure: the reasons a whole new pass is due, or none. */
function fullPassDue({ daysSinceFull, areasChangedALot, areaCount, unmappedFiles, unmappedLines }, t = DEFAULTS) {
  const out = [];
  if (daysSinceFull >= t.fullPassDays) out.push(`${Math.floor(daysSinceFull)} days since the last full pass`);
  if (areaCount > 0 && areasChangedALot / areaCount >= t.fullPassAreaShare) {
    out.push(`${areasChangedALot} of ${areaCount} areas changed a lot since the last full pass`);
  }
  if (unmappedFiles >= t.unmappedFiles || unmappedLines >= t.unmappedLines) {
    out.push(`${unmappedFiles} files (${unmappedLines} lines) belong to no area: the map is out of date`);
  }
  return out;
}

/** Pure: "added\tdeleted\tpath" lines to a map of path to changed lines (binary files count 0). */
function parseNumstat(text, ignore = () => false) {
  const out = new Map();
  for (const line of String(text).split('\n')) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    let file = m[3];
    const rename = file.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
    if (rename) file = `${rename[1]}${rename[3]}${rename[4]}`.replace(/\/\//g, '/');
    else if (file.includes(' => ')) file = file.split(' => ')[1];
    if (IGNORE.test(file) || ignore(file)) continue;
    const n = (m[1] === '-' ? 0 : Number(m[1])) + (m[2] === '-' ? 0 : Number(m[2]));
    out.set(file, (out.get(file) ?? 0) + n);
  }
  return out;
}

/** Pure: the whole plan from the ledger and the numbers git gave. */
function plan({ ledger, changed, sizes, sinceFull, today, budget = DEFAULTS.budget, t = DEFAULTS }) {
  const areas = ledger.areas ?? [];
  const tests = areas.map(inArea);
  const sum = (m, test) => [...m].filter(([f]) => test(f)).reduce((n, [, v]) => n + v, 0);
  let rows = areas.map((area, i) => {
    const files = [...changed.keys()].filter(tests[i]);
    const guardsTouched = (area.guards ?? []).filter((g) => changed.has(String(g).split(':')[0]));
    const row = {
      name: area.name,
      risk: area.risk ?? 'medium',
      files,
      changedLines: sum(changed, tests[i]),
      sizeLines: sum(sizes, tests[i]),
      guardsTouched,
      lastFullReadDate: area.lastFullRead?.date,
      today,
    };
    return { ...row, ...classify(row, t) };
  });
  rows = applyBudget(rows, budget);
  const mapped = (f) => tests.some((test) => test(f));
  const unmapped = [...changed.keys()].filter((f) => !mapped(f));
  const unmappedSince = [...sinceFull].filter(([f]) => !mapped(f));
  const areasChangedALot = areas.filter((_, i) => {
    const size = sum(sizes, tests[i]);
    const moved = sum(sinceFull, tests[i]);
    return size > 0 ? moved / size >= t.shareFull : moved > 0;
  }).length;
  const due = fullPassDue(
    {
      daysSinceFull: ledger.lastFullPass?.date ? days(ledger.lastFullPass.date, today) : Infinity,
      areasChangedALot,
      areaCount: areas.length,
      unmappedFiles: unmappedSince.length,
      unmappedLines: unmappedSince.reduce((n, [, v]) => n + v, 0),
    },
    t,
  );
  return { rows, unmapped, fullPassDue: due };
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function resolveEnd(end) {
  if (end) return end;
  try {
    git(['rev-parse', '--verify', '--quiet', 'origin/HEAD']);
    return 'origin/HEAD';
  } catch {
    return 'HEAD';
  }
}

function main(argv) {
  const arg = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : fallback;
  };
  const records = arg('records');
  if (!records) {
    console.error('usage: node area-plan.js --records <folder> [--end <commit>] [--budget <n>] [--json]');
    process.exit(2);
  }
  const ledgerPath = path.join(records, 'areas.json');
  if (!fs.existsSync(ledgerPath)) {
    console.error(`${ledgerPath} is missing: run a full pass first, which writes it.`);
    process.exit(2);
  }
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  const ignores = (ledger.ignore ?? []).map(matcher);
  const ignore = (f) => ignores.some((t) => t(f));
  const start = ledger.lastRun?.commit ?? ledger.lastFullPass?.commit;
  if (!start) {
    console.error('areas.json names no lastRun or lastFullPass commit.');
    process.exit(2);
  }
  const end = resolveEnd(arg('end'));
  const today = new Date().toISOString().slice(0, 10);
  const changed = parseNumstat(git(['diff', '--numstat', '-M', `${start}..${end}`]), ignore);
  const sizes = parseNumstat(git(['diff', '--numstat', EMPTY_TREE, end]), ignore);
  const fullStart = ledger.lastFullPass?.commit ?? start;
  const sinceFull = parseNumstat(git(['diff', '--numstat', '-M', `${fullStart}..${end}`]), ignore);
  const result = plan({ ledger, changed, sizes, sinceFull, today, budget: Number(arg('budget', DEFAULTS.budget)) });
  const endSha = git(['rev-parse', '--short', end]).trim();

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ start, end: endSha, today, ...result }, null, 2));
    return;
  }
  console.log(`Range ${start.slice(0, 7)}..${endSha}, ${changed.size} files changed.`);
  for (const r of result.rows) {
    const what = r.route === 'skip' ? 'skip' : `${r.route}${r.deferred ? ' (full deferred)' : ''}`;
    const why = r.reasons.length ? `: ${r.reasons.join('; ')}` : '';
    console.log(`- ${r.name} [${r.risk}] ${what}, ${r.changedLines} of ${r.sizeLines} lines${why}`);
  }
  if (result.unmapped.length) console.log(`Unmapped (no area): ${result.unmapped.join(', ')}`);
  console.log(result.fullPassDue.length ? `Full pass due: ${result.fullPassDue.join('; ')}` : 'Full pass due: no');
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { DEFAULTS, matcher, classify, applyBudget, fullPassDue, parseNumstat, plan };
