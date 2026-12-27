#!/usr/bin/env node
// Prove that exactly the picked tests are gone, and that what is left passes.
const fs = require('node:fs');
const { parseArgs } = require('node:util');

const HELP = `Usage: node compare-runs.js --before <run.json> --after <run.json> --picked <picked.json>
  Runs: Jest or Vitest --json results, or a text file with one test name per line.
  picked.json: [{"file", "name"}] or a list of names.
  Exit 1 if a test is gone that was not picked, a picked test is still there, or a test fails after.`;

const posix = (p) => String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');

function readRun(text) {
  if (!text.trimStart().startsWith('{')) {
    return text.split('\n').map((l) => l.trim()).filter(Boolean).map((name) => ({ file: '', name, status: 'passed' }));
  }
  const run = JSON.parse(text);
  if (!Array.isArray(run.testResults)) throw new Error('no testResults in the JSON: use the --json output of Jest or Vitest');
  return run.testResults.flatMap((f) => {
    const file = posix(f.name);
    const tests = (f.assertionResults ?? []).map((a) => ({ file, name: a.fullName, status: a.status }));
    // A file that does not even load has no tests listed, only a failed status.
    if (!tests.length && f.status === 'failed') return [{ file, name: '(the file did not run)', status: 'failed', broken: true }];
    return tests;
  });
}

// Two checkouts have different folders in front of the same paths. Find that pair of prefixes and cut it off.
function relativise(before, after) {
  const files = (run) => [...new Set(run.map((t) => t.file).filter(Boolean))];
  const byName = new Map();
  for (const f of files(before)) {
    const last = f.split('/').at(-1);
    byName.set(last, [...(byName.get(last) ?? []), f]);
  }
  const votes = new Map();
  for (const a of files(after)) {
    for (const b of byName.get(a.split('/').at(-1)) ?? []) {
      const x = a.split('/');
      const y = b.split('/');
      let n = 0;
      while (n < x.length && n < y.length && x[x.length - 1 - n] === y[y.length - 1 - n]) n += 1;
      const pair = JSON.stringify([y.slice(0, y.length - n).join('/'), x.slice(0, x.length - n).join('/')]);
      votes.set(pair, (votes.get(pair) ?? 0) + n);
    }
  }
  const [best] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
  const [fromBefore, fromAfter] = best ? JSON.parse(best) : ['', ''];
  const cut = (run, prefix) => run.map((t) => (prefix && t.file.startsWith(`${prefix}/`) ? { ...t, file: t.file.slice(prefix.length + 1) } : t));
  return [cut(before, fromBefore), cut(after, fromAfter)];
}

// An it.each title has placeholders where the run has values.
function titlePattern(name) {
  const parts = name.split(/%[sdifjop#]|\$\{?[\w.]+\}?/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(^| )${parts.join('.*?')}$`);
}

function matches(pick, test) {
  const file = posix(pick.file);
  if (file && test.file && !(test.file === file || test.file.endsWith(`/${file}`) || file.endsWith(`/${test.file}`))) return false;
  return titlePattern(pick.name).test(test.name);
}

function compare(beforeRun, afterRun, picked) {
  const [before, after] = relativise(beforeRun, afterRun);
  const picks = picked.map((p) => (typeof p === 'string' ? { name: p } : p));
  if (picks.some((p) => !p.name)) throw new Error('each picked test needs a name');
  const id = (t) => `${t.file}\0${t.name}`;
  // Count, do not just collect: two tests can share a name.
  const left = new Map();
  for (const t of after) left.set(id(t), (left.get(id(t)) ?? 0) + 1);
  const gone = [];
  for (const t of before) {
    if (left.get(id(t)) > 0) left.set(id(t), left.get(id(t)) - 1);
    else gone.push(t);
  }
  const added = after.filter((t) => {
    if (!(left.get(id(t)) > 0)) return false;
    left.set(id(t), left.get(id(t)) - 1);
    return !t.broken;
  });
  return {
    gone,
    goneAndPicked: gone.filter((t) => picks.some((p) => matches(p, t))),
    goneNotPicked: gone.filter((t) => !picks.some((p) => matches(p, t))),
    stillThere: after.filter((t) => picks.some((p) => matches(p, t))),
    neverThere: picks.filter((p) => !before.some((t) => matches(p, t))),
    added,
    failing: after.filter((t) => t.status === 'failed'),
  };
}

const ok = (r) => !r.goneNotPicked.length && !r.stillThere.length && !r.neverThere.length && !r.failing.length;

function toText(r) {
  const list = (items) => items.slice(0, 50).map((t) => `  - ${t.file ? `${t.file}: ` : ''}${t.name}`).join('\n')
    + (items.length > 50 ? `\n  ... and ${items.length - 50} more` : '');
  const line = (title, items) => `${title}: ${items.length}${items.length ? `\n${list(items)}` : ''}`;
  return [
    `Gone: ${r.gone.length}, of which picked: ${r.goneAndPicked.length}`,
    line('Gone but NOT picked', r.goneNotPicked),
    line('Picked but still there', r.stillThere),
    line('Picked but not in the run before', r.neverThere),
    line('New', r.added),
    line('Failing after', r.failing),
    ok(r) ? 'OK: exactly the picked tests are gone.' : 'NOT OK: see above.',
  ].join('\n');
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { before: { type: 'string' }, after: { type: 'string' }, picked: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) return console.log(HELP);
  if (!values.before || !values.after || !values.picked) throw new Error('--before, --after and --picked are needed (see --help)');
  const load = (file, parse) => {
    try { return parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`cannot read ${file}: ${e.message}`); }
  };
  const before = load(values.before, readRun);
  const after = load(values.after, readRun);
  if (!before.length || !after.length) throw new Error('a run with no tests in it cannot be compared');
  const result = compare(before, after, load(values.picked, JSON.parse));
  console.log(toText(result));
  if (!ok(result)) process.exitCode = 1;
}

module.exports = { readRun, compare, ok };

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`compare-runs: ${e.message}`); process.exit(1); }
}
