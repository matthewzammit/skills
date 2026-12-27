#!/usr/bin/env node
// Find test files that have gone red in the agents' own sessions. These are leads, not a verdict.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const HELP = `Usage: node find-good-tests.js [--root <repo>] [--days 30] [--projects <dir>] [--out <file.json>]
  Reads Claude Code session files (default ~/.claude/projects) and lists test files that failed in this repo.
  It prints paths, test names, counts and dates, never other session text.`;

const ANSI = /\u001b\[[0-9;?]*[a-zA-Z]/g;
const JS_TEST = /(\.(test|spec)\.[cm]?[jt]sx?|__tests__\/\S+\.[cm]?[jt]sx?)$/;

// What failed, as each runner prints it.
function findFailures(text) {
  const clean = text.replace(ANSI, '');
  const found = [];
  for (const m of clean.matchAll(/^[ \t]*FAIL[ \t]+(.+)$/gm)) {
    // Jest can put a project name before the path, Vitest puts "> test name" after it.
    const file = m[1].split(/\s+/).find((w) => JS_TEST.test(w));
    if (file) found.push({ file });
  }
  for (const m of clean.matchAll(/^FAILED[ \t]+(\S+\.py)::(\S+)/gm)) found.push({ file: m[1], name: m[2] });
  for (const m of clean.matchAll(/^[ \t]*--- FAIL: (Test[\w/]*)/gm)) found.push({ name: m[1].split('/')[0] });
  for (const m of clean.matchAll(/^rspec[ \t]+(\S+?\.rb)[:[]/gm)) found.push({ file: m[1] });
  return found;
}

const inside = (dir, roots) => roots.find((r) => dir === r || dir.startsWith(r + path.sep));

// The path inside the repo, or null when no such file is there now.
function repoPath(file, cwd, roots) {
  const absolute = path.resolve(cwd, file);
  const root = inside(absolute, roots);
  if (root && fs.existsSync(absolute)) return path.relative(root, absolute);
  // The runner may print paths from the repo root while the session sat in a subfolder.
  for (const r of roots) {
    const p = path.resolve(r, file);
    if (inside(p, [r]) && fs.existsSync(p)) return path.relative(r, p);
  }
  return null;
}

const resultText = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c?.text ?? '').join('\n') : '';

function sessionFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sessionFiles(p) : e.name.endsWith('.jsonl') ? [p] : [];
  }).sort();
}

async function scan({ roots, projects, since }) {
  const tests = new Map();
  const seen = new Set();
  let records = 0;
  for (const session of sessionFiles(projects)) {
    if (fs.statSync(session).mtimeMs < since) continue;
    let line = 0;
    for await (const raw of readline.createInterface({ input: fs.createReadStream(session), crlfDelay: Infinity })) {
      line += 1;
      if (!raw.includes('"cwd"')) continue;
      // Session history is large. Once it is known to hold this repo, parse only lines that can show a failure.
      if (records && !(raw.includes('"tool_result"') && (raw.includes('FAIL') || raw.includes('rspec ')))) continue;
      let record;
      try { record = JSON.parse(raw); } catch { continue; }
      if (!record.cwd || !inside(path.resolve(record.cwd), roots)) continue;
      const time = Date.parse(record.timestamp);
      if (time < since) continue;
      records += 1;
      const content = record.message?.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block?.type !== 'tool_result') continue;
        // A forked or resumed session copies its history: count each result once.
        if (seen.has(block.tool_use_id)) continue;
        seen.add(block.tool_use_id);
        const here = new Map();
        for (const f of findFailures(resultText(block.content))) {
          const key = f.file ? repoPath(f.file, record.cwd, roots) : `Go: ${f.name}`;
          if (!key) continue;
          if (!here.has(key)) here.set(key, new Set());
          if (f.name) here.get(key).add(f.name);
        }
        for (const [key, names] of here) {
          const t = tests.get(key) ?? { test: key, failures: 0, first: null, last: null, names: new Set(), events: [] };
          const day = record.timestamp?.slice(0, 10) ?? null;
          t.failures += 1;
          if (day && (!t.first || day < t.first)) t.first = day;
          if (day && (!t.last || day > t.last)) t.last = day;
          names.forEach((n) => t.names.add(n));
          t.events.push({ session, line });
          tests.set(key, t);
        }
      }
    }
  }
  return {
    found: records > 0,
    tests: [...tests.values()]
      .map((t) => ({ ...t, names: [...t.names].sort() }))
      .sort((a, b) => b.failures - a.failures || (a.test < b.test ? -1 : 1)),
  };
}

// The repo and its other git worktrees: a test that failed in one of them failed in this code.
function repoRoots(root) {
  const resolved = path.resolve(root);
  const roots = new Set([resolved, fs.realpathSync(resolved)]);
  try {
    const out = execFileSync('git', ['-C', resolved, 'worktree', 'list', '--porcelain'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const m of out.matchAll(/^worktree (.+)$/gm)) roots.add(path.resolve(m[1]));
  } catch { /* not a git repository: the folder alone */ }
  // Longest first, so a worktree inside another folder wins.
  return [...roots].sort((a, b) => b.length - a.length);
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string', default: '.' }, days: { type: 'string', default: '30' },
      projects: { type: 'string', default: path.join(os.homedir(), '.claude', 'projects') },
      out: { type: 'string' }, help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(HELP);
  const days = Number(values.days);
  if (!(days > 0)) throw new Error('--days must be a number above 0');
  if (!fs.existsSync(values.root)) throw new Error(`${values.root} does not exist`);
  const result = await scan({ roots: repoRoots(values.root), projects: values.projects, since: Date.now() - days * 864e5 });
  const { found: checked, ...rest } = result;
  if (values.out) fs.writeFileSync(values.out, `${JSON.stringify({ checked, days, ...rest }, null, 2)}\n`);
  if (!checked) {
    return console.log(`Session history: not checked (no session files for this repo in the last ${days} days).\nUse CI failures and git log instead.`);
  }
  console.log(`Test files that went red in agent sessions, last ${days} days: ${result.tests.length}`);
  console.log('These are leads. Read what happened next before you call a test good.\n');
  for (const t of rest.tests) {
    console.log(`${String(t.failures).padStart(4)}  ${t.first} to ${t.last}  ${t.test}${t.names.length ? `  [${t.names.slice(0, 3).join(', ')}]` : ''}`);
  }
}

module.exports = { findFailures, repoRoots, scan };

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { console.error(`find-good-tests: ${e.message}`); process.exit(1); });
}
