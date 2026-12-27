#!/usr/bin/env node
/**
 * Charge every minute of tool time in a window to a kind of call, and find single read-only calls sent one at a time.
 * Reads calls.json (transcripts.js). No tokens, no network. The free first step of a deep run (references/deep.md).
 *
 *   node time-map.js --calls calls.json [--metrics metrics.json] [--json out.json]
 *
 * The rules:
 * - Own time: calls of one message can run one after another, so a call's own seconds start at the later of its start
 *   and the end of the message's calls that finished before it. No second is counted twice. Questions to the person,
 *   calls over 30 minutes and machine stalls are left out, as metrics.js leaves them out.
 * - Kind: read from the command itself (the program it runs), not from a list of one repo's scripts.
 * - A command with several programs goes to the one with the highest median among the calls where it ran alone, else
 *   the first one. The chained share says how much of a kind was guessed that way.
 */
const fs = require('node:fs');
const { parseArgs, median, p90, round, sum, ms, printElapsed } = require('./common.js');
const { compute, markWaits } = require('./metrics.js');

const BACKGROUND = 'Bash (background launch)';
const INLINE = (lang) => `${lang} (inline script)`;
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'time', 'nohup', 'exec', 'command', 'builtin', 'sudo', 'env', 'caffeinate']);
// Words that are not the work of a command.
const TRIVIAL = new Set(['cd', 'export', 'echo', 'printf', 'set', 'unset', 'source', '.', 'true', 'false', 'exit', 'return', 'local',
  'read', 'test', '[', '[[', ']]', 'pwd', 'for', 'case', 'select', 'done', 'fi', 'esac', 'in', 'wait', 'shift', 'trap', 'break', 'continue', ':']);
// Beside another program these only trim its output or tidy files, so they are not what the call was for.
const HELPERS = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'rg', 'sed', 'awk', 'wc', 'sort', 'uniq', 'cut', 'tr', 'tee', 'jq', 'xargs', 'column', 'less',
  'ls', 'mkdir', 'cp', 'mv', 'rm', 'touch', 'ln', 'chmod', 'date', 'basename', 'dirname', 'uptime']);
const READERS = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'rg', 'sed', 'awk', 'wc', 'sort', 'uniq', 'cut', 'tr', 'jq', 'ls', 'find',
  'stat', 'file', 'du', 'column', 'nl', 'basename', 'dirname', 'realpath', 'which', 'date', 'diff', 'tree']);
const GIT_READS = new Set(['git log', 'git show', 'git diff', 'git status', 'git grep', 'git blame', 'git ls-files', 'git rev-parse', 'git merge-base']);
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);

const base = (p) => p.replace(/\/+$/, '').split('/').pop();

/** A command without its heredoc bodies. A body cut off before its end (calls.json keeps 4,000 characters) goes too. */
function dropHeredocs(cmd) {
  const out = [];
  const open = [];
  for (const line of String(cmd).split('\n')) {
    if (open.length) {
      if (line.trim() === open[0]) open.shift();
      continue;
    }
    out.push(line);
    for (const m of line.matchAll(/(?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/g)) open.push(m[2]);
  }
  return out.join('\n');
}

/** A command as one string per simple command. Heredoc bodies are dropped. */
function commandParts(cmd) {
  let c = dropHeredocs(cmd).replace(/\\\n/g, ' ');
  // Wrappers that only run what follows them: a one-line alarm, and `sh -c "..."`.
  c = c.replace(/\bperl\s+-e\s+(['"])[^'"\n]*alarm[^'"\n]*\1(\s+\d+)?/g, ' ');
  c = c.replace(/(?<![\w.-])(?:ba|z)?sh\s+-l?c\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/g, (m, a, b) => `\n${a !== undefined ? a : b}\n`);
  // A quoted word with no space or operator in it is a path or a name and stays, and a quoted path to a program keeps
  // its last part. Any other quoted text is emptied.
  c = c.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (m, a, b) => {
    const s = a !== undefined ? a : b;
    if (/^[^\s;&|()<>#`]+$/.test(s)) return s;
    return /^[~/.$][^\n;&|<>]*\/[^/\n;&|<>]+$/.test(s) ? base(s).replace(/\s+/g, '-') : 'Q';
  });
  c = c.replace(/(^|\s)#[^\n]*/g, '$1').replace(/\d*>&\d|&>>?\s*\S+|<<<?-?\s*\S+|\d*>>?\s*\S+|(^|\s)<\s*\S+/g, ' ');
  const bits = c.split(/(&&|\|\||\$\(|[;|&\n()`])/);
  const out = [];
  for (let i = 0; i < bits.length; i += 2) {
    const text = bits[i].trim();
    if (text) out.push(text);
  }
  return out;
}

/** The kind one simple command runs, or null when it does no work of its own (a `cd`, an assignment, a `done`). */
function programOf(text) {
  const w = text.split(/\s+/);
  for (;;) {
    if (!w.length) return null;
    if (KEYWORDS.has(w[0]) || /^[A-Za-z_]\w*\+?=/.test(w[0])) w.shift();
    else if (w[0] === 'timeout' || w[0] === 'gtimeout') { w.shift(); while (w.length && /^(-|\d)/.test(w[0])) w.shift(); } else if (w[0] === 'xargs') { w.shift(); while (w.length && /^(-|\d|Q$|\{\})/.test(w[0])) w.shift(); } else break;
  }
  const first = w[0];
  if (TRIVIAL.has(first) || first === 'sleep' || first === 'Q') return null;
  if (!/^[\w./~$@{}+-]+$/.test(first) || /^[-\d{}]/.test(first)) return null;
  const prog = base(first);
  const args = w.slice(1);
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(prog)) {
    const a = args.filter((x) => !/^(-s|--silent)$/.test(x));
    if (a[0] === 'run' || a[0] === 'run-script') return a[1] ? `${prog} run ${a[1]}` : `${prog} run`;
    const sub = a.find((x) => !x.startsWith('-'));
    return sub ? `${prog} ${sub}` : prog;
  }
  if (prog === 'npx' || prog === 'bunx') {
    const sub = args.find((x) => !x.startsWith('-'));
    return sub && sub !== 'Q' ? `${prog} ${base(sub)}` : prog;
  }
  if (prog === 'git') {
    let i = 0;
    while (i < args.length && args[i].startsWith('-')) i += args[i] === '-C' || args[i] === '-c' ? 2 : 1;
    return args[i] ? `git ${args[i]}` : 'git';
  }
  if (prog === 'gh' || prog === 'xcrun') return args[0] && !args[0].startsWith('-') ? `${prog} ${args[0]}` : prog;
  const lang = /^python[\d.]*$/.test(prog) ? 'python' : ['node', 'deno', 'ruby', 'bash', 'sh', 'zsh'].includes(prog) ? prog : null;
  if (lang) {
    if (lang === 'node' && args.includes('--test')) return 'node --test';
    const inline = args.findIndex((x) => x === '-c' || x === '-e' || x === '-' || x === '-p');
    const at = args.findIndex((x) => !x.startsWith('-'));
    if (lang === 'python' && args[0] === '-m' && args[1]) return `python -m ${args[1]}`;
    if (at === -1 || (inline !== -1 && inline < at)) return INLINE(lang);
    const file = base(args[at]);
    if (/\.(sh|bash|zsh)$/.test(file)) return `./${file}`;
    return /\.\w+$/.test(file) ? `${['bash', 'sh', 'zsh'].includes(lang) ? './' : `${lang} `}${file}` : INLINE(lang);
  }
  if (/\.(sh|bash|zsh)$/.test(prog)) return `./${prog}`;
  if (first.startsWith('$') && !/\.\w+$/.test(prog)) return null;
  return prog;
}

/** A foreground wait, or null: following a log, a loop that sleeps, watching a CI run. */
function waitKind(cmd) {
  const bare = commandParts(cmd).join('\n');
  if (/(^|\n)(timeout\s+\S+\s+)?tail\s([^\n]*\s)?(-[a-zA-Z]*[fF]|--follow)(\s|=|$)/.test(bare)) return 'wait: tail -f';
  if (/\bgh\s+(run\s+watch|pr\s+checks\b[^\n]*--watch)/.test(bare)) return 'wait: gh run watch';
  const loop = /(^|\n)(while|until)\b/.test(bare) || /(^|\n)for\b[^\n]*(\bseq\b|\{\d+\.\.\d+\})/.test(bare) || /(^|\n)for \w+ in\s*\n(seq)\b/.test(bare);
  if (loop && /(^|\n)(do\s+)?sleep\s/.test(bare)) return 'wait: loop with sleep';
  // A sleep of 10 s or more with nothing beside it but a look at the result.
  if (/(^|\n)sleep\s+(\d{2,})/.test(bare) && programs(cmd).every((n) => HELPERS.has(n))) return 'wait: sleep';
  return null;
}

/** The programs a command runs, in order. Helpers (a `tail` on the output, a `mkdir`) are left out beside real work. */
function programs(cmd) {
  const all = [...new Set(commandParts(cmd).map((p) => programOf(p)).filter(Boolean))];
  const work = all.filter((n) => !HELPERS.has(n));
  return work.length ? work : all;
}

const movedToBackground = (r) => /moved to (the )?background/.test(r.res_head || '');

/** The candidate kinds of one call. One name, except a chained Bash command. */
function candidates(r) {
  if (r.name === 'Bash') {
    if (r.bg && !movedToBackground(r)) return [BACKGROUND];
    const cmd = r.cmd || '';
    const wait = waitKind(cmd);
    if (wait) return [wait];
    const names = programs(cmd);
    if (names.length) return names;
    return [/(^|[;&|\n]\s*)sleep\s+\d/.test(cmd) ? 'wait: sleep' : 'shell only (cd, echo, variables)'];
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(r.name);
  if (mcp) return [`${/^[0-9a-f]{8}-/.test(mcp[1]) ? `connector ${mcp[1].slice(0, 8)}` : mcp[1]}: ${mcp[2]}`];
  return [r.name];
}

/** Set `own_s` on every call: its seconds not already counted by an earlier-finished call of the same message. */
function ownSeconds(calls) {
  const byMsg = new Map();
  for (const r of calls) {
    r.own_s = 0;
    if (r.t1 == null) continue;
    const k = `${r.session}\n${r.msg}`;
    if (!byMsg.has(k)) byMsg.set(k, []);
    byMsg.get(k).push(r);
  }
  for (const rs of byMsg.values()) {
    let end = -Infinity;
    for (const r of rs.sort((a, b) => a.t1 - b.t1 || a.t0 - b.t0)) {
      if (!r.wait) r.own_s = Math.max(0, r.t1 - Math.max(r.t0, end)) / 1000;
      end = Math.max(end, r.t1);
    }
  }
}

/** Give every call one `kind`, and `chained` when its command ran several programs. */
function assignKinds(calls) {
  const list = calls.map((r) => [r, candidates(r)]);
  const alone = new Map();
  for (const [r, c] of list) {
    if (c.length !== 1 || r.t1 == null || r.wait) continue;
    if (!alone.has(c[0])) alone.set(c[0], []);
    alone.get(c[0]).push(r.tool_s);
  }
  const med = new Map([...alone].map(([k, xs]) => [k, median(xs)]));
  for (const [r, c] of list) {
    r.chained = c.length > 1;
    const known = c.filter((n) => med.has(n)).sort((a, b) => med.get(b) - med.get(a));
    r.kind = c.length === 1 ? c[0] : known[0] || c[0];
  }
}

function isReadOnly(r) {
  if (READ_TOOLS.has(r.name)) return true;
  if (r.name !== 'Bash' || r.bg || !r.cmd || waitKind(r.cmd)) return false;
  const bare = dropHeredocs(r.cmd).replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, 'Q').replace(/\d*>&\d|\d*>>?\s*\/dev\/null/g, '');
  if (/>|\bsed\b[^|;&\n]*\s-i|-delete\b|-exec\b|<</.test(bare)) return false;
  const names = commandParts(r.cmd).map((p) => programOf(p)).filter(Boolean);
  return names.length > 0 && names.every((n) => READERS.has(n) || GIT_READS.has(n));
}

const RUN_BREAK_MS = 10 * 60000;

/**
 * Runs of 2 or more messages in a row in one session, each one read-only call. Each extra message is a round trip that
 * one message might have saved. A person's message or a 10 minute gap ends a run.
 */
function loneReads(calls, humans = []) {
  const bySession = new Map();
  for (const r of calls) {
    if (!bySession.has(r.session)) bySession.set(r.session, new Map());
    const msgs = bySession.get(r.session);
    if (!msgs.has(r.msg)) msgs.set(r.msg, []);
    msgs.get(r.msg).push(r);
  }
  let runs = 0;
  const gaps = [];
  for (const [s, msgs] of bySession) {
    const hs = humans.filter((h) => h.session === s).map((h) => ms(h.ts));
    let prev = null;
    let len = 0;
    for (const rs of [...msgs.values()].sort((a, b) => a[0].t0 - b[0].t0)) {
      const r = rs.length === 1 && rs[0].t1 != null && !rs[0].wait && isReadOnly(rs[0]) ? rs[0] : null;
      const joins = r && prev && r.t0 >= prev.t1 && r.t0 - prev.t1 < RUN_BREAK_MS && !hs.some((h) => h > prev.t1 && h <= r.t0);
      if (joins) {
        if (len === 1) runs += 1;
        len += 1;
        gaps.push((r.t0 - prev.t1) / 1000);
      } else len = r ? 1 : 0;
      prev = r;
    }
  }
  return { runs, extra_turns: gaps.length, median_gap_s: median(gaps), min: round(sum(gaps) / 60, 1) };
}

// One real deep run: 29,769 calls, 4 helpers, 15.5 million tokens (about 14 million cached re-reads), 12 minutes.
const COST = { helper_tokens_m: 2.6, lead_tokens_m: 5, minutes: 12, build_times_audit: 5 };
const tokensFor = (helpers) => round(COST.lead_tokens_m + helpers * COST.helper_tokens_m, 1);

const WEEK_MS = 7 * 86400000;

/** The whole map. `metrics` is metrics.json when it is already there; else it is computed here. */
function timeMap(data, metrics = null) {
  const agent = (metrics || compute(data, null)).agent;
  const { calls } = markWaits(data.calls);
  ownSeconds(calls);
  assignKinds(calls);
  const start = data.window ? ms(data.window.start_utc) : Math.min(...calls.map((r) => r.t0));
  const end = data.window ? ms(data.window.end_utc) : Math.max(...calls.map((r) => r.t0)) + 1;
  const weeks = Math.max(1, Math.ceil((end - start) / WEEK_MS - 0.01));
  const total = sum(calls.map((r) => r.own_s));
  const byKind = new Map();
  for (const r of calls) {
    if (!byKind.has(r.kind)) byKind.set(r.kind, []);
    byKind.get(r.kind).push(r);
  }
  const kinds = [...byKind].map(([kind, rs]) => {
    const s = sum(rs.map((r) => r.own_s));
    const timed = rs.filter((r) => r.t1 != null && !r.wait).map((r) => r.tool_s);
    const week = new Array(weeks).fill(0);
    for (const r of rs) week[Math.min(weeks - 1, Math.max(0, Math.floor((r.t0 - start) / WEEK_MS)))] += r.own_s;
    return {
      kind, calls: rs.length, min: round(s / 60, 1), share: total ? round(s / total, 3) : 0, median_s: median(timed), p90_s: p90(timed),
      chained_share: round(rs.filter((r) => r.chained).length / rs.length, 2), week_min: week.map((x) => round(x / 60, 1)),
    };
  }).sort((a, b) => b.min - a.min || b.calls - a.calls);
  const first = calls.length ? new Date(Math.min(...calls.map((r) => r.t0))).toISOString().slice(0, 10) : null;
  return {
    window: data.window || null,
    first_day_found: first,
    // A last column shorter than a week says how many days it holds, so it does not read as a good week.
    week_starts: Array.from({ length: weeks }, (_, i) => {
      const days = Math.round((end - start - i * WEEK_MS) / 86400000);
      return `${new Date(start + i * WEEK_MS + 43200000).toISOString().slice(5, 10)}${days < 7 ? ` (${days} d)` : ''}`;
    }),
    headline: {
      sessions: new Set(calls.map((r) => r.session)).size, calls: calls.length,
      tool_own_h: round(total / 3600, 1), agent_wait_h: round(agent.agent_wait_min / 60, 1), job_wait_h: round(agent.job_wait_min / 60, 1),
      model_h: round(agent.model_min / 60, 1), person_h: round(agent.person_wait_min / 60, 1),
    },
    longest_waits: agent.background_wait_examples || [],
    kinds,
    lone_reads: loneReads(calls, data.humans || []),
    cost: { ...COST, one_helper_tokens_m: tokensFor(1), four_helpers_tokens_m: tokensFor(4) },
  };
}

function text(T, top = 25) {
  const h = T.headline;
  const out = [
    `# Time map${T.window ? ` ${T.window.from} to ${T.window.to} (end exclusive)` : ''}. Oldest call found: ${T.first_day_found}.`,
    '',
    `Tool own time ${h.tool_own_h} h, waiting on agents ${h.agent_wait_h} h, waiting on background jobs ${h.job_wait_h} h, model time ${h.model_h} h,`,
    `waiting on you at a question or a prompt ${h.person_h} h. ${h.sessions} sessions, ${h.calls} calls.`,
    'Hours are added over sessions that ran at the same time, so they are not hours of your day.',
    ...(T.longest_waits.length ? [`Longest single waits: ${T.longest_waits.map((w) => `${w.min} min on ${w.on === 'agent' ? 'an agent' : 'a job'} (${w.session}, ${w.at} UTC)`).join('; ')}.`] : []),
    '',
    `## Top ${Math.min(top, T.kinds.length)} of ${T.kinds.length} kinds, by own minutes (chained: share of calls that ran several programs)`,
    '',
    `| kind | calls | min | share | median s | p90 s | chained | ${T.week_starts.map((w) => `week ${w}`).join(' | ')} |`,
    `|---|---|---|---|---|---|---|${T.week_starts.map(() => '---').join('|')}|`,
    ...T.kinds.slice(0, top).map((k) => `| ${k.kind} | ${k.calls} | ${k.min} | ${Math.round(k.share * 100)}% | ${k.median_s ?? ''} | ${k.p90_s ?? ''} | ${Math.round(k.chained_share * 100)}% | ${k.week_min.join(' | ')} |`),
    '',
    '## Lone reads',
    '',
    `${T.lone_reads.runs} runs of single read-only calls sent one message after another, ${T.lone_reads.extra_turns} extra turns, median gap ${T.lone_reads.median_gap_s ?? '-'} s, ${T.lone_reads.min} min.`,
    'An upper bound: some of these needed the answer before the next call (in one real run only about a third to a half',
    'were truly independent).',
    '',
    '## What a deep run costs (an estimate from one run)',
    '',
    `About ${T.cost.one_helper_tokens_m} million tokens with 1 helper, about ${T.cost.four_helpers_tokens_m} million with 4 (most of them cached re-reads), about ${T.cost.minutes} minutes.`,
    `The cost follows the number of helpers, not the number of calls. Building the picks costs more: in that run, all`,
    `eleven fixes used about ${T.cost.build_times_audit} times the audit.`,
  ];
  return out.join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.calls) throw new Error('give --calls calls.json');
  const data = JSON.parse(fs.readFileSync(String(args.calls), 'utf8'));
  const metrics = args.metrics ? JSON.parse(fs.readFileSync(String(args.metrics), 'utf8')) : null;
  const T = timeMap(data, metrics);
  if (args.json) fs.writeFileSync(String(args.json), JSON.stringify(T, null, 1));
  console.log(text(T));
}

if (require.main === module) {
  try { main(); printElapsed(); } catch (e) { console.error(e.message); printElapsed(); process.exit(1); }
}

module.exports = { dropHeredocs, commandParts, programOf, programs, waitKind, ownSeconds, assignKinds, isReadOnly, loneReads, timeMap, text };
