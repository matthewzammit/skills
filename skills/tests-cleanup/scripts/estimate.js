#!/usr/bin/env node
// Count the tests in a repo and estimate what a run of this skill would cost, before anything starts.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const HELP = `Usage: node estimate.js [--root <repo>] [--sample] [--json <out.json>]
  Counts test files and written tests (tracked by git) and estimates the tokens and cost.
  --sample  also list the files in the sample batches
  --json    write the batches and the numbers to a file`;

// The one real run the estimate is scaled from.
const REFERENCE = { tests: 8959, tokens: 187e6, usd: 62, helpers: 281 };
const MAX_LINES = 1100;
const MAX_FILES = 14;

const count = (text, re) => (text.match(re) ?? []).length;

const LANGUAGES = [
  {
    name: 'JavaScript / TypeScript',
    file: (p) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) || /(^|\/)__tests__\/.+\.[cm]?[jt]sx?$/.test(p),
    tests: (t) => count(t, /(?<![.\w$])(it|test)(\.(each|skip|only|concurrent|failing))*\s*[(`]/g),
  },
  {
    name: 'Python',
    file: (p) => /(^|\/)test_[^/]*\.py$|_test\.py$/.test(p),
    tests: (t) => count(t, /^[ \t]*(async[ \t]+)?def[ \t]+test_/gm),
  },
  { name: 'Go', file: (p) => /_test\.go$/.test(p), tests: (t) => count(t, /^func[ \t]+Test\w*\(/gm) },
  { name: 'Ruby', file: (p) => /_spec\.rb$/.test(p), tests: (t) => count(t, /^[ \t]*it[ \t(]+["']/gm) },
  { name: 'Java / Kotlin', file: (p) => /Tests?\.(java|kt)$/.test(p), tests: (t) => count(t, /@(Test|ParameterizedTest)\b/g) },
  { name: 'C#', file: (p) => /Tests?\.cs$/.test(p), tests: (t) => count(t, /\[(Fact|Theory|Test)\b/g) },
  {
    name: 'PHP',
    file: (p) => /Test\.php$/.test(p),
    // A method can have both the attribute and the name: count it once.
    tests: (t) => count(t, /#\[Test\]\s*(public\s+)?function\s+(?!test)|function\s+test\w*/g),
  },
];

const languageOf = (file) => LANGUAGES.find((l) => l.file(file));
const countTests = (file, text) => languageOf(file)?.tests(text) ?? 0;
const countLines = (text) => (text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0);

// Files sorted by path, so one batch holds neighbours. A file over the line limit gets its own batch.
function makeBatches(files) {
  const batches = [];
  let current = null;
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (!current || current.files.length >= MAX_FILES || current.lines + f.lines > MAX_LINES) {
      current = { files: [], lines: 0, tests: 0 };
      batches.push(current);
    }
    current.files.push(f.path);
    current.lines += f.lines;
    current.tests += f.tests;
  }
  return batches;
}

// Spread across the list, so the sample is not all one folder.
function sampleIndexes(total) {
  if (!total) return [];
  const n = Math.max(1, Math.min(5, Math.ceil(total * 0.1)));
  return Array.from({ length: n }, (_, i) => Math.floor(((i + 0.5) * total) / n));
}

const twoDigits = (x) => Number(x.toPrecision(2));

// High is the rate of the reference run, which marked everything twice. Low is half: one marking round.
function estimate(tests) {
  const high = tests / REFERENCE.tests;
  const millions = (share) => twoDigits(Math.max(1, (share * REFERENCE.tokens) / 1e6));
  const dollars = (share) => twoDigits(Math.max(1, share * REFERENCE.usd));
  return { millions: [millions(high / 2), millions(high)], usd: [dollars(high / 2), dollars(high)] };
}

const describe = (e) =>
  `about ${e.millions[0]} to ${e.millions[1]} million tokens, $${e.usd[0]} to $${e.usd[1]} at December 2026 list prices`;

function readRepo(root) {
  const listed = execFileSync('git', ['-C', root, 'ls-files', '-z'], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  }).split('\0').filter(Boolean);
  const files = [];
  let rust = false;
  for (const p of listed) {
    const isTest = Boolean(languageOf(p));
    if (!isTest && !p.endsWith('.rs')) continue;
    let text;
    try { text = fs.readFileSync(path.join(root, p), 'utf8'); } catch { continue; } // deleted but still in the index
    if (p.endsWith('.rs')) { rust ||= /#\[(\w+::)?test\]/.test(text); continue; }
    files.push({ path: p, lines: countLines(text), tests: countTests(p, text) });
  }
  return { files, rust };
}

function summarise({ files, rust }) {
  const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
  const batches = makeBatches(files);
  const sample = sampleIndexes(batches.length);
  const sampleTests = sum(sample.map((i) => batches[i]), 'tests');
  return {
    tests: sum(files, 'tests'), files: files.length, lines: sum(files, 'lines'), rust, batches, sample, sampleTests,
    sampleFiles: sample.reduce((n, i) => n + batches[i].files.length, 0),
    full: estimate(sum(files, 'tests')), sampleEstimate: estimate(sampleTests),
  };
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { root: { type: 'string', default: '.' }, sample: { type: 'boolean' }, json: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) return console.log(HELP);
  let repo;
  try { repo = readRepo(values.root); } catch { throw new Error(`${values.root} is not a git repository`); }
  const s = summarise(repo);
  if (s.rust) console.log('Note: Rust tests inside source files are not counted.');
  if (!s.files) return console.log('No test files found.');
  console.log(`Tests: ${s.tests} (counted by pattern, so close, not exact)
Test files: ${s.files}
Test lines: ${s.lines}
Batches: ${s.batches.length}

Full run: ${describe(s.full)}.
Sample (${s.sample.length} of ${s.batches.length} batches, ${s.sampleFiles} files, ${s.sampleTests} tests): ${describe(s.sampleEstimate)}.

A full run uses a LOT of tokens. The sample costs a small part of it, plus the lead's own work,
which does not shrink with the sample.
Most of it is cached re-reads, which cost much less than new tokens.
An estimate from one real run. Yours can differ.`);
  if (values.sample) {
    for (const i of s.sample) console.log(`\nBatch ${i + 1}\n${s.batches[i].files.join('\n')}`);
  }
  if (values.json) fs.writeFileSync(values.json, `${JSON.stringify(s, null, 2)}\n`);
}

module.exports = { countTests, countLines, makeBatches, sampleIndexes, estimate, summarise };

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`estimate: ${e.message}`); process.exit(1); }
}
