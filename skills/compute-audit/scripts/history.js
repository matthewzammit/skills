#!/usr/bin/env node
/**
 * When was this computer short of CPU, swap or disk while agents worked, and what heavy work ran then? Reads the Claude
 * Code transcripts of this repo and its worktrees, helpers included, one line at a time. No tokens, no network. Run it
 * from the repo root.
 *
 *   node history.js [--days 28 | --from YYYY-MM-DD --to YYYY-MM-DD] [--cores N] [--ram-gb N] [--json out.json]
 *   options: --match <folder text> (repeatable, instead of this repo's folders)  --projects <dir>
 *
 * The rules:
 * - A reading is a number somebody printed: 1-minute load, swap used, free memory percent, disk free. It is taken only
 *   from the result of a Bash call that runs a tool which prints it, so a `grep` of a file that mentions loads is not one.
 *   A load line from a script counts when it is a whole `uptime` line or a bare `load averages: a b c` line. The clock in
 *   an `uptime` line must fit the call, so an old line read back from a log is not a new reading.
 * - Where Claude Code cut a long result, the lines beside the cut may be half a number, so they are not read.
 * - Episode: readings over a line (load 3 x cores, swap used half the RAM, disk free under 15 GB), joined when under
 *   60 minutes apart.
 * - Heavy calls (tests, typecheck, lint, full gate, push, install, native build) are swept across all sessions. A
 *   background call counts only when its hand-back says when it ended. A question, a call over 30 minutes and a machine
 *   stall are left out, because nobody knows how long they really ran.
 * - Hard signs (out of memory, disk full), also from log files read back later, are candidates. Open each one before you count it.
 * Only program names are printed, never commands.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');
const { parseArgs, windowFrom, median, round, sum, ms, localDay, printElapsed, redact } = require('./common.js');

const LINES = { loadPerCore: 3, swapOfRam: 0.5, diskFreeGb: 15 };
const JOIN_MS = 60 * 60000;
const CLOCK_SLACK_MS = 3 * 60000;
const BG_MAX_MS = 60 * 60000;

// ---- Splitting a command ----

const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'time', 'nohup', 'exec', 'command', 'builtin', 'sudo', 'env', 'caffeinate']);
// Words that are not the work of a command.
const TRIVIAL = new Set(['cd', 'export', 'echo', 'printf', 'set', 'unset', 'source', '.', 'true', 'false', 'exit', 'return', 'local',
  'read', 'test', '[', '[[', ']]', 'pwd', 'for', 'case', 'select', 'done', 'fi', 'esac', 'in', 'wait', 'shift', 'trap', 'break', 'continue', ':']);
const INLINE = (lang) => `${lang} (inline script)`;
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

// ---- What a command runs ----

const MEASURE = new Set(['uptime', 'w', 'sysctl', 'memory_pressure', 'top', 'vm_stat', 'free', 'df', 'swapon']);
// Programs that only show or manage things. A word like "jest" among their arguments is not a test run.
const NOT_WORK = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'rg', 'sed', 'awk', 'wc', 'sort', 'uniq', 'cut', 'tr', 'jq', 'ls', 'find', 'stat', 'file', 'du',
  'column', 'nl', 'diff', 'tree', 'less', 'man', 'col', 'which', 'type', 'echo', 'printf', 'pgrep', 'pkill', 'kill', 'killall', 'ps', 'lsof', 'open', 'code',
  'rm', 'cp', 'mv', 'mkdir', 'touch', 'ln', 'chmod', 'basename', 'dirname', 'realpath', 'date', 'curl', 'tee', 'xargs', 'brew']);

/** A program that does work of its own: not a reader, a measuring tool, `gh`, or git other than a push. */
const isWork = (prog) => !NOT_WORK.has(prog) && !MEASURE.has(prog) && !/^(git|gh)(\s|$)/.test(prog.replace(/^git push$/, 'push'));

/** The simple commands of a Bash call as { text, prog }. */
function parts(cmd) {
  // commandParts drops a redirect with its target, and a `;` stuck to the target would go with it (`2>/dev/null;`).
  return commandParts(String(cmd || '').replace(/(>>?\s*[^\s;&|()<>'"]+)(?=[;&|)])/g, '$1 ')).map((text) => ({ text, prog: programOf(text) })).filter((p) => p.prog);
}

/** The measuring tools a command really runs, also inside `$( )` in a quoted string. */
function measureTools(cmd) {
  const tools = new Set(parts(cmd).map((p) => p.prog).filter((p) => MEASURE.has(p)));
  for (const m of dropHeredocs(cmd || '').matchAll(/"(?:[^"\\]|\\.)*"/g)) {
    for (const s of m[0].matchAll(/\$\(\s*([\w_]+)/g)) if (MEASURE.has(s[1])) tools.add(s[1]);
  }
  return tools;
}

/** True when the command runs a script or a hook that could print a load line of its own. */
function runsScript(cmd) {
  return parts(cmd).some(({ prog }) => {
    if (NOT_WORK.has(prog) || MEASURE.has(prog)) return false;
    if (prog === 'git' || prog.startsWith('git ')) return prog === 'git push' || prog === 'git commit';
    return true;
  });
}

// ---- Heavy kinds ----

const KIND_ORDER = ['native build', 'full gate', 'push', 'tests', 'typecheck', 'lint', 'install'];
const PM = '(?:npm|pnpm|yarn|bun)(?: run)?';
const UPTO = '[^\\n|;&]*'; // the rest of one command: flags and task names before the one that matters
const KIND_RE = {
  'native build': /expo run:(ios|android)|\b(npm|pnpm|yarn|bun) (run )?(ios|android|run:ios|run:android|prebuild)\b|react-native run-(ios|android)|\bxcodebuild\b|pod install|expo prebuild|gradlew\s+\S*(assemble|bundle|install)|flutter (build|run)|\bfastlane\s/,
  'full gate': /\b(npm|pnpm|yarn|bun)( run)?( -s| --silent)* (validate|verify|preflight|check:all|check-all)(?![\w:-])/,
  tests: new RegExp(`\\b(jest|vitest|mocha|node --test|pytest|tox|rspec|phpunit|${PM} test|make (test|check)|dotnet test|swift test|flutter test|cargo test|go test)\\b`
    + `|gradlew\\b${UPTO}(\\b(test|check)|Test\\b)|\\bmvnw?\\b${UPTO}\\b(test|verify)\\b|\\bxcodebuild\\b${UPTO}\\btest\\b`),
  typecheck: new RegExp(`\\b(tsc|vue-tsc|mypy|pyright|${PM} (typecheck|type-check|tsc)|cargo check)\\b`),
  lint: new RegExp(`\\b(eslint|biome (check|lint)|ruff|golangci-lint|rubocop|swiftlint|ktlint|detekt|${PM} lint|make lint|cargo clippy|go vet)\\b`
    + `|gradlew\\b${UPTO}\\b(lint|ktlintCheck|detekt)`),
  install: /\b(npm (ci|install|i)|pnpm (i|install)|yarn( install)?(?=\s*($|[;&|)]))|bun install|pip install|bundle install|poetry install)\b/,
};
const LOOKS_ONLY = /(^|\s)(--version|--help|--dry-run|--delete|-version|-list|-showBuildSettings)(\s|$)/;
// Words in front of a command that only limit or re-run it: `nice`, `eval`, a repo's own timeout runner.
const WRAPPER = /^(?:(?:[A-Za-z_]\w*=\S*|nice(?:\s+-n\s*-?\d+)?|ionice(?:\s+-c\s*\d)?|eval)\s+|(?:npm|pnpm|yarn)(?:\s+run)?(?:\s+-s)?\s+[\w:-]*timeout[\w:-]*\s+(?:--\s+)?\d+\s+)+/;

const RUNNERS = /^(npm|npx|pnpm|yarn|bunx?|node|python|git|make|cargo|go|gradlew|xcodebuild|pod|flutter|\.\/gradlew)\b/;

/** The name to print: the tool a wrapper runs (`./queue.sh npx jest` is `npx jest`), else the program itself. */
function shownName(text, prog) {
  if (RUNNERS.test(prog) && !/inline script/.test(prog)) return prog;
  const inner = /\s((?:npm|npx|pnpm|yarn|bunx|node)\s.*)$/.exec(text);
  return (inner && programOf(inner[1])) || prog;
}

/**
 * The heavy kinds of a call, each with the program that did it. One simple command at a time, so a `grep jest` or a
 * `pkill jest` is not a test run.
 */
function heavyKinds(r) {
  const found = new Map();
  if (r.name !== 'Bash' || !r.cmd) return found;
  for (const part of parts(r.cmd)) {
    const text = part.text.replace(WRAPPER, '');
    const prog = text === part.text ? part.prog : programOf(text) || part.prog;
    if (!isWork(prog) || LOOKS_ONLY.test(text)) continue;
    for (const kind of KIND_ORDER) {
      // A branch name can hold a tool's name (`git push origin jest-speed`), so a push is only a push.
      const hit = prog === 'git push' ? kind === 'push' : kind !== 'push' && KIND_RE[kind].test(text);
      if (hit && !found.has(kind)) found.set(kind, redact(shownName(text, prog)));
    }
  }
  return found;
}

const mainKind = (kinds) => KIND_ORDER.find((k) => kinds.has(k));

// ---- Readings ----

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const num = (s) => Number(String(s).replace(',', '.'));
const THREE = `${NUM},?\\s+${NUM},?\\s+${NUM}`;
const UPTIME_LINE = new RegExp(`^\\s*(?:top - )?(\\d{1,2}):(\\d\\d)(?::\\d\\d)?\\s*([ap]\\.?m\\.?)?\\s+up\\s.*load averages?:\\s*${THREE}\\s*$`, 'i');
const BARE_LOAD = new RegExp(`^\\s*load averages?:\\s*${THREE}\\s*$`, 'i');
const TOP_LOAD = new RegExp(`^\\s*Load Avg:\\s*${THREE}`, 'i');
const SYSCTL_LOAD = new RegExp(`^\\s*(?:vm\\.loadavg:\\s*)?\\{\\s*${NUM}\\s+${NUM}\\s+${NUM}\\s*\\}\\s*$`);
const PROC_LOAD = /^\s*(\d+\.\d+) (\d+\.\d+) (\d+\.\d+) \d+\/\d+ \d+\s*$/;

const UNIT = { b: 1 / 1024 ** 3, k: 1 / 1024 ** 2, m: 1 / 1024, g: 1, t: 1024 };
const toGb = (n, unit) => num(n) * UNIT[unit.toLowerCase()[0]];

// Marks Claude Code leaves where it cut a long result.
const CUT_MARK = /^\s*(\.\.\.|\u2026)\s*$|(lines|characters|chars) (were )?truncated|\boutput truncated\b/i;

/** The lines of a result that are whole: beside a cut, half a line may be half a number. */
function wholeLines(text) {
  const lines = String(text || '').split('\n');
  const cuts = lines.map((l) => CUT_MARK.test(l));
  return lines.filter((l, i) => !cuts[i] && !cuts[i - 1] && !cuts[i + 1]);
}

/**
 * The moment an `uptime` clock stands for, or null when it does not fit the call. `uptime` prints local time; the
 * clock is compared on a 12 hour circle, so both clock styles fit.
 */
function clockTime(hh, mm, t0, t1) {
  const lo = t0 - CLOCK_SLACK_MS;
  const hi = (t1 == null ? t0 : t1) + CLOCK_SLACK_MS;
  const d = new Date(lo);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(hh) % 12, Number(mm)).getTime();
  for (let k = -1; k <= 4; k++) {
    const t = at + k * 12 * 3600000;
    if (t + 59999 >= lo && t <= hi) return Math.min(Math.max(t, t0), t1 == null ? t0 : t1);
  }
  return null;
}

/** Free disk in GB from the row for the main disk, or null. `flags` is the df command text. */
function diskFree(lines, cmdText) {
  let blockGb = null;
  if (/\bdf\b[^\n|;&]*\s-[a-zA-Z]*k/.test(cmdText)) blockGb = UNIT.k;
  else if (/\bdf\b[^\n|;&]*\s-[a-zA-Z]*g/.test(cmdText)) blockGb = UNIT.g;
  else if (/\bdf\b[^\n|;&]*\s-[a-zA-Z]*m/.test(cmdText)) blockGb = UNIT.m;
  const rows = [];
  for (const line of lines) {
    const head = /^Filesystem\s+(\S+)/.exec(line);
    if (head) {
      const size = /^(\d+)([KMG]?)-?blocks$/i.exec(head[1]);
      if (size) {
        const u = size[2] ? UNIT[size[2].toLowerCase()] : UNIT.b;
        blockGb = Number(size[1]) * u;
      }
      continue;
    }
    const m = /^\S.*?\s+(\d+(?:[.,]\d+)?)([BKMGT]i?)?\s+(\d+(?:[.,]\d+)?)([BKMGT]i?)?\s+(\d+(?:[.,]\d+)?)([BKMGT]i?)?\s+\d+%\s+(?:\S+\s+\S+\s+\d+%\s+)?(\/.*?)\s*$/.exec(line);
    if (!m) continue;
    const [, , , , , avail, unit, mount] = m;
    if (mount !== '/' && mount !== '/System/Volumes/Data') continue;
    const gb = unit ? toGb(avail, unit) : blockGb ? num(avail) * blockGb : null;
    if (gb != null) rows.push({ mount, gb });
  }
  const pick = rows.find((x) => x.mount === '/System/Volumes/Data') || rows[0];
  return pick ? round(pick.gb, 1) : null;
}

/** Swap used in GB and free memory percent from `free` output. */
function fromFree(lines, cmdText) {
  const flag = /\bfree\b[^\n|;&]*\s(-[bkmg]\b|--bytes|--kibi|--mebi|--gibi)/.exec(cmdText);
  const def = !flag ? 'k' : ({ '--bytes': 'b', '--kibi': 'k', '--mebi': 'm', '--gibi': 'g' }[flag[1]] || flag[1][1]);
  const val = (s) => {
    const m = /^(\d+(?:[.,]\d+)?)([BKMGT]i?)?$/.exec(s);
    return m ? toGb(m[1], m[2] || def) : null;
  };
  const out = {};
  for (const line of lines) {
    const w = line.trim().split(/\s+/);
    if (w[0] === 'Swap:' && w.length >= 4 && val(w[2]) != null) out.swap = val(w[2]);
    if (w[0] === 'Mem:' && w.length >= 7 && val(w[1]) && val(w[6]) != null) out.freePct = Math.round((val(w[6]) / val(w[1])) * 100);
  }
  return out;
}

/**
 * The readings of one call from its result: `loads` [{ load, t }], and the worst swap, free percent and disk free it
 * printed. `stale` counts `uptime` lines whose clock does not fit the call.
 */
function readingsOf(r, output) {
  const out = { loads: [], swapGb: null, freePct: null, diskGb: null, stale: 0 };
  if (r.name !== 'Bash' || !r.cmd || !output) return out;
  const tools = measureTools(r.cmd);
  const proc = /\/proc\/loadavg/.test(r.cmd);
  if (!tools.size && !proc && !runsScript(r.cmd)) return out;
  const t0 = ms(r.ts_use);
  const t1 = r.ts_res ? ms(r.ts_res) : null;
  const lines = wholeLines(output);
  const seen = new Set();
  const addLoad = (m, i, t) => {
    const load = [num(m[i]), num(m[i + 1]), num(m[i + 2])];
    const key = `${load.join(' ')} ${t}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.loads.push({ load: load[0], t });
    }
  };
  const worst = (k, v, pick) => { if (v != null && Number.isFinite(v)) out[k] = out[k] == null ? v : pick(out[k], v); };
  const end = t1 == null ? t0 : t1;
  for (const line of lines) {
    let m = UPTIME_LINE.exec(line);
    if (m) {
      const t = clockTime(m[1], m[2], t0, t1);
      if (t == null) out.stale++;
      else addLoad(m, 4, t);
      continue;
    }
    if ((m = BARE_LOAD.exec(line))) addLoad(m, 1, end);
    else if (tools.has('top') && (m = TOP_LOAD.exec(line))) addLoad(m, 1, end);
    else if (tools.has('sysctl') && /vm\.loadavg/.test(r.cmd) && (m = SYSCTL_LOAD.exec(line))) addLoad(m, 1, end);
    else if (proc && (m = PROC_LOAD.exec(line))) addLoad(m, 1, end);
    if (tools.has('sysctl') && (m = /^\s*(?:vm\.swapusage:\s*)?total = \d+(?:[.,]\d+)?[KMGT]\s+used = (\d+(?:[.,]\d+)?)([KMGT])/.exec(line))) worst('swapGb', toGb(m[1], m[2]), Math.max);
    if (tools.has('top') && (m = /^\s*([KMGT])iB Swap:.*?(\d+(?:[.,]\d+)?)\s+used/.exec(line))) worst('swapGb', toGb(m[2], m[1]), Math.max);
    if ((tools.has('memory_pressure')) && (m = /System-wide memory free percentage:\s*(\d+)\s*%/.exec(line))) worst('freePct', Number(m[1]), Math.min);
  }
  if (tools.has('free')) {
    const f = fromFree(lines, r.cmd);
    worst('swapGb', f.swap, Math.max);
    worst('freePct', f.freePct, Math.min);
  }
  if (tools.has('swapon')) {
    const used = lines.map((l) => /^\/\S+\s+\S+\s+\d+(?:[.,]\d+)?[BKMGT]\s+(\d+(?:[.,]\d+)?)([BKMGT])\s+-?\d+\s*$/.exec(l)).filter(Boolean);
    if (used.length) worst('swapGb', sum(used.map((m) => toGb(m[1], m[2]))), Math.max);
  }
  if (tools.has('df')) worst('diskGb', diskFree(lines, r.cmd), Math.min);
  if (out.swapGb != null) out.swapGb = round(out.swapGb, 1);
  return out;
}

/** Every reading in a window, one row per value, by time. */
function readings(calls) {
  const rows = [];
  let stale = 0;
  for (const r of calls) {
    const x = r.reading;
    if (!x) continue;
    stale += x.stale;
    const base = { session: r.session.slice(0, 8), id: r.id };
    const t = ms(r.ts_res || r.ts_use);
    for (const l of x.loads) rows.push({ ...base, t: l.t, kind: 'load', value: l.load });
    if (x.swapGb != null) rows.push({ ...base, t, kind: 'swap', value: x.swapGb });
    if (x.freePct != null) rows.push({ ...base, t, kind: 'free', value: x.freePct });
    if (x.diskGb != null) rows.push({ ...base, t, kind: 'disk', value: x.diskGb });
  }
  return { rows: rows.sort((a, b) => a.t - b.t), stale };
}

const overLine = (x, m) => (x.kind === 'load' && x.value >= LINES.loadPerCore * m.cores)
  || (x.kind === 'swap' && x.value >= LINES.swapOfRam * m.ramGb)
  || (x.kind === 'disk' && x.value < LINES.diskFreeGb);

const WAITS_ON_PERSON_S = 1800;
const STALL_MS = 10 * 60000;
const QUICK_TOOL_RE = /^(?:Read|Edit|Write|Grep|Glob|ToolSearch|TodoWrite|NotebookEdit)$/;

/**
 * The machine stalls in a set of calls (see the header): `[start, end]` in ms, merged and sorted.
 *
 * @param {{ name: string, t0: number, t1: number | null }[]} calls
 * @returns {[number, number][]}
 */
function machineStalls(calls) {
  const pts = calls.flatMap((r) => (r.t1 == null ? [r.t0] : [r.t0, r.t1])).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    if (b - a < STALL_MS) continue;
    if (calls.some((r) => QUICK_TOOL_RE.test(r.name) && r.t1 != null && r.t0 <= a && r.t1 >= b)) out.push([a, b]);
  }
  return out;
}
/** Start and end in ms, and `wait` on a call over 30 minutes (a prompt left open) or across a machine stall. */
function markWaits(rawCalls) {
  const calls = rawCalls.map((r) => ({ ...r, t0: ms(r.ts_use), t1: r.ts_res ? ms(r.ts_res) : null, wait: r.tool_s > WAITS_ON_PERSON_S }));
  const stalls = machineStalls(calls);
  for (const r of calls) if (r.t1 != null && stalls.some(([a, b]) => r.t0 <= a && r.t1 >= b)) r.wait = true;
  return calls;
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

// ---- Heavy intervals and overlap ----

/** When each heavy call ran, and the ones that are left out because nobody can tell. */
function intervals(data) {
  const calls = markWaits(data.calls);
  ownSeconds(calls);
  // The first hand-back of a background job says when it ended.
  const ended = new Map();
  for (const e of data.ends || []) if (!ended.has(e.use_id) || ms(e.ts) < ended.get(e.use_id)) ended.set(e.use_id, ms(e.ts));
  const list = [];
  const left = { no_result: 0, background_no_end: 0, background_too_long: 0, waits_and_stalls: 0 };
  for (const r of calls) {
    const kinds = heavyKinds(r);
    if (!kinds.size || r.refused) continue;
    // A trailing `&` or nohup with no `wait` leaves a job running after the call returns, with no record of its end.
    const bare = dropHeredocs(r.cmd).replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, 'Q');
    const detached = /(^|[^&>\d])&\s*($|\n|\))|\bnohup\b/.test(bare) && !/(^|[;&|\n])\s*wait\b/.test(bare);
    let a;
    let b;
    if (r.bg) {
      b = ended.get(r.id);
      if (b == null || b <= r.t0) { left.background_no_end++; continue; }
      if (b - r.t0 > BG_MAX_MS) { left.background_too_long++; continue; }
      a = r.t0;
    } else if (r.t1 == null) { left.no_result++; continue; } else if (r.wait) { left.waits_and_stalls++; continue; } else if (detached) { left.background_no_end++; continue; } else {
      // Calls of one message can run one after another, so a call starts where its earlier sibling ended.
      a = r.t1 - r.own_s * 1000;
      b = r.t1;
    }
    if (b - a <= 0) continue;
    const kind = mainKind(kinds);
    list.push({ id: r.id, session: r.session.slice(0, 8), a, b, kind, kinds: [...kinds.keys()], name: kinds.get(kind) });
  }
  return { list: list.sort((x, y) => x.a - y.a), left };
}

/** How many heavy calls ran at once, over time: minutes per count, the peak, the worst days, and `beside_s` per call. */
function sweep(list) {
  const points = list.flatMap((x, i) => [[x.a, 1, i], [x.b, -1, i]]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const active = new Set();
  const min = [0, 0, 0, 0];
  const days = new Map();
  const beside = list.map(() => 0);
  let peak = { n: 0, at: null, ms: 0 };
  let prev = null;
  for (const [t, step, i] of points) {
    const n = active.size;
    if (n && t > prev) {
      min[Math.min(n, 4) - 1] += (t - prev) / 60000;
      if (n > 1) for (const k of active) beside[k] += (t - prev) / 1000;
      // A span over midnight is split between its days.
      for (let a = prev; a < t;) {
        const d = new Date(a);
        const b = Math.min(t, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
        const day = days.get(localDay(d)) || { day: localDay(d), heavy_min: 0, together_min: 0, peak: 0 };
        day.heavy_min += (b - a) / 60000;
        if (n > 1) day.together_min += (b - a) / 60000;
        day.peak = Math.max(day.peak, n);
        days.set(day.day, day);
        a = b;
      }
      if (n > peak.n) peak = { n, at: prev, ms: t - prev, ids: [...active].map((k) => list[k].id) };
      else if (n === peak.n) peak.ms += t - prev;
    }
    if (step > 0) active.add(i);
    else active.delete(i);
    prev = t;
  }
  list.forEach((x, k) => { x.beside_s = beside[k]; });
  const total = sum(min);
  return {
    minutes: { 1: round(min[0], 1), 2: round(min[1], 1), 3: round(min[2], 1), '4+': round(min[3], 1) },
    total_min: round(total, 1),
    alone_share: total ? round(min[0] / total, 2) : null,
    peak: peak.n ? { jobs: peak.n, at: new Date(peak.at).toISOString(), min_at_peak: round(peak.ms / 60000, 1), ids: peak.ids } : null,
    worst_days: [...days.values()].sort((a, b) => b.together_min - a.together_min || b.peak - a.peak || b.heavy_min - a.heavy_min).slice(0, 5)
      .map((d) => ({ day: d.day, heavy_min: round(d.heavy_min, 1), together_min: round(d.together_min, 1), peak: d.peak })),
  };
}

/** Per kind: the median seconds alone against beside other heavy work (for at least half of the call). */
function byKind(list) {
  return KIND_ORDER.map((kind) => {
    const xs = list.filter((x) => x.kind === kind);
    const secs = (pick) => xs.filter(pick).map((x) => (x.b - x.a) / 1000);
    const alone = secs((x) => x.beside_s === 0);
    const over = secs((x) => x.beside_s * 2000 >= x.b - x.a);
    const enough = (v) => (v.length >= 10 ? median(v) : null);
    return { kind, n: xs.length, alone_n: alone.length, alone_median_s: enough(alone), overlapped_n: over.length, overlapped_median_s: enough(over) };
  }).filter((k) => k.n);
}

// ---- Episodes and hard signs ----

function episodes(rows, list, machine) {
  const groups = [];
  for (const x of rows.filter((r) => overLine(r, machine))) {
    const g = groups[groups.length - 1];
    if (g && x.t - g.end < JOIN_MS) {
      g.end = x.t;
      g.over.push(x);
    } else groups.push({ start: x.t, end: x.t, over: [x] });
  }
  return groups.map((g) => {
    const inside = rows.filter((r) => r.t >= g.start && r.t <= g.end);
    const pick = (kind, fn) => {
      const v = inside.filter((r) => r.kind === kind).map((r) => r.value);
      return v.length ? fn(...v) : null;
    };
    const running = list.filter((x) => x.a <= g.end && x.b >= g.start);
    const heavy = {};
    for (const x of running) heavy[x.name] = (heavy[x.name] || 0) + 1;
    return {
      start: new Date(g.start).toISOString(),
      end: new Date(g.end).toISOString(),
      min: round((g.end - g.start) / 60000, 1),
      readings: g.over.length,
      over: [...new Set(g.over.map((x) => x.kind))],
      peak_load: pick('load', Math.max),
      peak_swap_gb: pick('swap', Math.max),
      least_free_pct: pick('free', Math.min),
      least_disk_gb: pick('disk', Math.min),
      sessions: [...new Set([...g.over.map((x) => x.session), ...running.map((x) => x.session)])],
      heavy,
      ids: [...new Set(g.over.map((x) => x.id))].slice(0, 10),
    };
  });
}

const SIGNS = [
  ['out of memory', /heap out of memory/i],
  ['out of memory', /\bexit(?:ed)?(?: with)?(?: code| status)?[ =:]+137\b/i],
  ['out of memory', /\bSIGKILL\b|\bKilled: 9\b/],
  ['disk full', /No space left on device|\bENOSPC\b/],
];
const BUILD_OR_SERVER = /\b(build|bundle|compile)\b|\b(npm|pnpm|yarn|bun)(\s+run)?\s+(dev|start|serve|preview)\b|\bexpo (start|export)\b|\bnext (dev|start)\b|\bvite\b|^(make|docker|cargo|gradle|\.\/gradlew|xcodebuild)\b/;

// Agents often send a build to a log file and read the log later, so the sign is in the reader's output. The time is
// when it was read. A transcript or a document that only talks about a sign is not a log.
const READS_LOG = /\.log\b/;
const NOT_A_LOG = /\.jsonl\b|\.md\b/;

/**
 * A sign of a full memory or disk, or null: in the output of a build, test, install or server, or (`from_log`, weaker)
 * in a log file read back later.
 */
function signOf(r, output) {
  if (r.name !== 'Bash' || !r.cmd || r.refused) return null;
  const kinds = heavyKinds(r);
  const server = parts(r.cmd).find((p) => isWork(p.prog) && p.prog !== 'git push' && BUILD_OR_SERVER.test(p.text));
  const fromLog = !kinds.size && !server && READS_LOG.test(r.cmd) && !NOT_A_LOG.test(r.cmd);
  if (!kinds.size && !server && !fromLog) return null;
  const sign = SIGNS.find(([, re]) => re.test(output || ''));
  if (!sign) return null;
  if (fromLog) return { sign: sign[0], seen: sign[1].exec(output)[0], name: 'a log read back', from_log: true };
  return { sign: sign[0], seen: sign[1].exec(output)[0], name: kinds.size ? kinds.get(mainKind(kinds)) : redact(server.prog) };
}

const hardSigns = (calls) => calls.filter((r) => r.sign).map((r) => ({ at: r.ts_use, session: r.session.slice(0, 8), id: r.id, ...r.sign }));

// ---- Reading the transcripts ----

/** Claude Code names a project folder after its path, with every character that is not a letter or digit as "-". */
const encodeProjectPath = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');

/** The repo's worktrees, main checkout first. */
function worktreePaths(cwd = process.cwd()) {
  try {
    return execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 })
      .split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
  } catch { return [cwd]; }
}

/** Every `.jsonl` file under a folder: a session, and its helpers' files below it. */
function transcriptFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return transcriptFiles(p);
    return e.name.endsWith('.jsonl') ? [p] : [];
  });
}

/** The folder a transcript folder's sessions ran in, from the first record that says, or null. */
function cwdOf(dir) {
  for (const n of fs.readdirSync(dir)) {
    if (!n.endsWith('.jsonl')) continue;
    const buf = Buffer.alloc(65536);
    const fd = fs.openSync(path.join(dir, n), 'r');
    const read = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buf.toString('utf8', 0, read));
    if (m) return JSON.parse(m[1]);
  }
  return null;
}

/**
 * The project folders of this repo: each current worktree (and hidden worktrees inside it), and removed worktrees that
 * sat beside the main checkout. A folder named like a neighbour of the main checkout is read only when the parent
 * really holds worktrees, no checkout of that name is there now, and its sessions ran in this repo or in a checkout that is
 * gone. So a neighbouring project is not read.
 */
function projectFolders(projectsDir, { match, worktrees }) {
  if (!fs.existsSync(projectsDir)) return [];
  const names = fs.readdirSync(projectsDir).filter((n) => fs.statSync(path.join(projectsDir, n)).isDirectory());
  if (match && match.length) return names.filter((n) => match.some((m) => n.includes(m)));
  const prefixes = worktrees.map(encodeProjectPath);
  const [main, ...others] = worktrees;
  const parent = main && path.dirname(main);
  const holdsWorktrees = main && (others.some((w) => path.dirname(w) === parent) || /^(main|master)$/.test(path.basename(main)));
  const inside = (dir, root) => dir === root || dir.startsWith(root + path.sep);
  let beside = [];
  try {
    // Only a checkout counts: a removed worktree can leave a plain folder behind.
    beside = fs.readdirSync(parent).filter((d) => fs.existsSync(path.join(parent, d, '.git'))).map((d) => encodeProjectPath(path.join(parent, d)));
  } catch { /* parent unreadable */ }
  return names.filter((n) => {
    if (prefixes.some((p) => n === p || n.startsWith(`${p}--`))) return true;
    if (!holdsWorktrees || !n.startsWith(`${encodeProjectPath(parent)}-`)) return false;
    // A folder that is still there and is not a worktree is another project.
    if (beside.some((b) => n === b || n.startsWith(`${b}--`))) return false;
    const cwd = cwdOf(path.join(projectsDir, n));
    if (!cwd || !inside(cwd, parent) || cwd === parent) return false;
    return worktrees.some((w) => inside(cwd, w)) || !fs.existsSync(path.join(parent, path.relative(parent, cwd).split(path.sep)[0], '.git'));
  });
}

function textOf(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  return content.map((c) => (typeof c === 'string' ? c : (c && c.type === 'text' && c.text) || '')).join('\n');
}

const newState = () => ({ calls: new Map(), ends: [], taskEnds: [] });

/** A background job's hand-back: it names the call that launched it, or at least its task. */
function addHandBack(state, ts, text) {
  if (!/^\s*<task-notification>/.test(text)) return;
  const use = /<tool-use-id>\s*([^<\s]+)\s*<\/tool-use-id>/.exec(text);
  const task = /<task-id>\s*([^<\s]+)\s*<\/task-id>/.exec(text);
  if (use) state.ends.push({ use_id: use[1], ts });
  else if (task) state.taskEnds.push({ task_id: task[1], ts });
}

/**
 * Fold one transcript record into the calls. A result is read at once and its text dropped, so memory stays small. A
 * forked or resumed session copies earlier records, so a tool id counts once.
 */
function addRecord(state, d, folder, win) {
  const ts = d.timestamp;
  if (!ts) return;
  if (d.type === 'queue-operation') {
    if (d.operation === 'enqueue') addHandBack(state, ts, textOf(d.content));
    return;
  }
  if (d.type === 'attachment') {
    const a = d.attachment || {};
    if (a.type === 'queued_command') addHandBack(state, ts, textOf(a.prompt));
    return;
  }
  const content = d.message && d.message.content;
  if (d.type === 'user' && typeof content === 'string') {
    addHandBack(state, ts, content);
    return;
  }
  if (!Array.isArray(content)) return;
  for (const c of content) {
    if (!c) continue;
    if (d.type === 'assistant' && c.type === 'tool_use' && c.id) {
      if (state.calls.has(c.id) || ts < win.startIso || ts >= win.endIso) continue;
      const rec = { id: c.id, session: d.sessionId || folder, helper: Boolean(d.isSidechain), msg: d.message.id || d.uuid, name: c.name || '', ts_use: ts, ts_res: null, tool_s: null };
      if (rec.name === 'Bash') {
        const input = c.input || {};
        rec.cmd = String(input.command || '');
        rec.bg = input.run_in_background === true || input.run_in_background === 'true';
      }
      state.calls.set(c.id, rec);
    } else if (d.type === 'user' && c.type === 'tool_result') {
      const rec = state.calls.get(c.tool_use_id);
      if (!rec || rec.ts_res) continue;
      rec.ts_res = ts;
      rec.tool_s = (ms(ts) - ms(rec.ts_use)) / 1000;
      if (rec.name !== 'Bash') continue;
      const output = textOf(c.content);
      const head = output.slice(0, 400);
      rec.refused = Boolean(c.is_error) && /hook error|blocked by hook|auto mode classifier|doesn't want to proceed|user (rejected|denied)|permission (was )?denied/i.test(head);
      const task = /(?:running in background with ID: |moved to the background \(ID: )([\w-]+)/.exec(head);
      if (task || /moved to (the )?background|running in (the )?background/i.test(head)) rec.bg = true;
      if (task) rec.task_id = task[1];
      rec.reading = readingsOf(rec, output);
      rec.sign = signOf(rec, output);
    } else if (d.type === 'user' && c.type === 'text') addHandBack(state, ts, c.text || '');
  }
}

/** Image data is large and never read, so it goes before the line is parsed. */
const dropImages = (line) => (line.length > 20000 ? line.replace(/"(data|base64)":"[A-Za-z0-9+/=\\]{2000,}"/g, '"$1":""') : line);

async function readFile(state, file, folder, win) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"') && !line.includes('<task-notification>')) continue;
    let d;
    try { d = JSON.parse(dropImages(line)); } catch { continue; }
    addRecord(state, d, folder, win);
  }
}

/** The calls in time order, and when each background job ended. */
function finish(state) {
  const calls = [...state.calls.values()].sort((a, b) => (a.ts_use < b.ts_use ? -1 : a.ts_use > b.ts_use ? 1 : 0));
  const byTask = new Map(calls.filter((r) => r.task_id).map((r) => [r.task_id, r.id]));
  const ends = [...state.ends, ...state.taskEnds.filter((e) => byTask.has(e.task_id)).map((e) => ({ use_id: byTask.get(e.task_id), ts: e.ts }))];
  // A hand-back names a background launch, whatever the launch's own words were.
  for (const e of ends) if (state.calls.has(e.use_id)) state.calls.get(e.use_id).bg = true;
  return { calls, ends };
}

async function readHistory({ projectsDir, folders, win }) {
  const files = [];
  for (const folder of folders) {
    for (const p of transcriptFiles(path.join(projectsDir, folder))) {
      const at = fs.statSync(p).mtimeMs;
      if (at >= win.start.getTime()) files.push({ p, folder, at });
    }
  }
  files.sort((a, b) => a.at - b.at);
  const state = newState();
  for (const { p, folder } of files) await readFile(state, p, folder, win);
  return { window: { from: win.from, to: win.to }, folders: folders.length, files: files.length, ...finish(state) };
}

function history(data, machine) {
  const { rows, stale } = readings(data.calls);
  const { list, left } = intervals(data);
  const overlap = sweep(list);
  if (overlap.peak) overlap.peak.names = list.filter((x) => overlap.peak.ids.includes(x.id)).map((x) => `${x.name} (${x.session})`);
  const count = (kind) => rows.filter((r) => r.kind === kind).length;
  const worst = (kind, fn) => {
    const v = rows.filter((r) => r.kind === kind);
    if (!v.length) return null;
    const w = v.reduce((a, b) => (fn(b.value, a.value) ? b : a));
    return { value: w.value, at: new Date(w.t).toISOString(), id: w.id };
  };
  const bash = data.calls.filter((r) => r.name === 'Bash');
  return {
    window: data.window || null,
    read: {
      folders: data.folders, files: data.files, calls: data.calls.length, bash_calls: bash.length,
      bash_by_helpers: bash.filter((r) => r.helper).length, sessions: new Set(data.calls.map((r) => r.session)).size,
    },
    machine: { cores: machine.cores, ram_gb: machine.ramGb },
    counts: { load: count('load'), swap: count('swap'), free: count('free'), disk: count('disk'), stale_uptime_lines: stale },
    worst: { load: worst('load', (a, b) => a > b), swap: worst('swap', (a, b) => a > b), free: worst('free', (a, b) => a < b), disk: worst('disk', (a, b) => a < b) },
    readings: rows.map((r) => ({ at: new Date(r.t).toISOString(), session: r.session, id: r.id, kind: r.kind, value: r.value })),
    episodes: episodes(rows, list, machine),
    heavy_calls: list.length,
    left_out: left,
    overlap,
    by_kind: byKind(list),
    hard_signs: hardSigns(data.calls),
  };
}

// ---- Text ----

const local = (iso) => {
  const d = new Date(iso);
  return `${localDay(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function text(H) {
  const m = H.machine;
  const none = 'no reading found';
  const show = (k, label, unit, word) => (H.worst[k]
    ? `- ${label}: ${H.counts[k]} readings, ${word} ${H.worst[k].value}${unit} at ${local(H.worst[k].at)}`
    : `- ${label}: ${none}`);
  const out = [
    `# Compute history${H.window ? ` ${H.window.from} to ${H.window.to} (end exclusive)` : ''}. Times are local.`,
    '',
    `Read ${H.read.files ?? 0} transcript files of ${H.read.folders ?? 0} project folders: ${H.read.calls} tool calls, ${H.read.bash_calls} of them commands (${H.read.bash_by_helpers} by helpers), ${H.read.sessions} sessions.`,
    `Lines used: ${m.cores} cores, ${m.ram_gb} GB of RAM. Over a line: load ${LINES.loadPerCore * m.cores} or more, swap used ${round(m.ram_gb * LINES.swapOfRam, 1)} GB or more, disk free under ${LINES.diskFreeGb} GB.`,
    'A load, swap or disk number is known only where someone printed it. Quiet hours are not measured.',
    '',
    '## Readings',
    show('load', '1-minute load', '', 'highest'),
    show('swap', 'swap used', ' GB', 'most'),
    show('free', 'free memory', '%', 'least'),
    show('disk', 'disk free', ' GB', 'least'),
    ...(H.counts.stale_uptime_lines ? [`- ${H.counts.stale_uptime_lines} uptime lines did not fit their call's clock (read back from a log or a document) and are not counted.`] : []),
    '',
    `## Episodes (${H.episodes.length})`,
  ];
  if (!H.episodes.length) out.push(H.readings.length ? 'No reading was over a line.' : `${none}.`);
  for (const [i, e] of H.episodes.entries()) {
    const peaks = [
      e.peak_load != null ? `load ${e.peak_load}` : null,
      e.peak_swap_gb != null ? `swap ${e.peak_swap_gb} GB` : null,
      e.least_free_pct != null ? `free ${e.least_free_pct}%` : null,
      e.least_disk_gb != null ? `disk ${e.least_disk_gb} GB` : null,
    ].filter(Boolean).join(', ');
    const heavy = Object.entries(e.heavy).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${n} x ${k}`).join(', ');
    out.push(`${i + 1}. ${local(e.start)} to ${local(e.end)} (${e.min} min, over: ${e.over.join(', ')}). ${peaks}. ${e.sessions.length} session(s). Heavy then: ${heavy || 'none seen'}.`);
  }
  const o = H.overlap;
  out.push('', '## Heavy work at the same time (tests, typecheck, lint, full gate, push, install, native build)',
    'A call counts as running from its start to its end, also while it waits in a queue or sleeps. A script with a name of',
    'its own is not seen as heavy work.');
  if (!H.heavy_calls) out.push('No heavy call found.');
  else {
    out.push(`${H.heavy_calls} heavy calls. Minutes with 1 running: ${o.minutes[1]}; 2: ${o.minutes[2]}; 3: ${o.minutes[3]}; 4 or more: ${o.minutes['4+']}. Alone: ${Math.round(o.alone_share * 100)}% of heavy time.`);
    if (o.peak) out.push(`Peak: ${o.peak.jobs} at once, first at ${local(o.peak.at)}, ${o.peak.min_at_peak} min at that count in all. Running at the first peak: ${o.peak.names.join(', ')}.`);
    out.push('', 'Worst days (by minutes with 2 or more running):', ...o.worst_days.map((d) => `- ${d.day}: ${d.together_min} min together of ${d.heavy_min} heavy min, peak ${d.peak}`));
    const side = (v, n) => (v == null ? `too few (n ${n})` : `${v} s (n ${n})`);
    out.push('', '| kind | calls | median alone | median overlapped (half its time or more) |', '|---|---|---|---|',
      ...H.by_kind.map((k) => `| ${k.kind} | ${k.n} | ${side(k.alone_median_s, k.alone_n)} | ${side(k.overlapped_median_s, k.overlapped_n)} |`),
      'Long calls meet other work more often, so a slower overlapped median is a sign, not proof.');
  }
  const l = H.left_out;
  out.push('', `Left out of the overlap: ${l.background_no_end} background calls with no known end, ${l.background_too_long} background calls over 60 min, ${l.no_result} calls with no result, ${l.waits_and_stalls} calls that waited on you or sat across a stall.`);
  out.push('', `## Hard signs (${H.hard_signs.length}). Candidates: open each before you count it.`);
  if (!H.hard_signs.length) out.push('None found in the results of builds, tests, installs and servers, or in logs read back later.');
  if (H.hard_signs.some((s) => s.from_log)) out.push('"A log read back" is weaker: the time is when it was read, and one event can be read many times.');
  for (const s of H.hard_signs) out.push(`- ${local(s.at)}, ${s.sign} ("${s.seen}"), ${s.name}, session ${s.session}, call ${s.id}`);
  return out.join('\n');
}

const NOT_CHECKED = 'History: not checked. No Claude Code transcripts were found for this repo and window. Run now.js, and say\nthat the history was not checked.';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const positive = (v, name, d) => {
    if (v === undefined) return d;
    const n = Number(v);
    if (!(n > 0)) throw new Error(`${name} must be a number over 0`);
    return n;
  };
  const machine = {
    cores: positive(args.cores, '--cores', os.cpus().length),
    ramGb: positive(args['ram-gb'], '--ram-gb', round(os.totalmem() / 1024 ** 3, 1)),
  };
  const win = windowFrom(args);
  const projectsDir = path.resolve(String(args.projects || path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects')));
  const folders = projectFolders(projectsDir, { match: [].concat(args.match || []).map(String), worktrees: worktreePaths() });
  const data = await readHistory({ projectsDir, folders, win });
  const H = data.calls.length ? history(data, machine) : null;
  if (args.json) fs.writeFileSync(String(args.json), JSON.stringify(H || { checked: false }, null, 1));
  console.log(H ? text(H) : NOT_CHECKED);
}

if (require.main === module) main().then(() => printElapsed(), (e) => { console.error(e.message); printElapsed(); process.exit(1); });

module.exports = {
  measureTools, heavyKinds, wholeLines, readingsOf, intervals, sweep, byKind, hardSigns, history, text,
  encodeProjectPath, projectFolders, newState, addRecord, finish, readHistory, programs: parts,
};
