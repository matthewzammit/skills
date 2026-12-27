#!/usr/bin/env node
/**
 * Read Claude Code transcripts for one repo and one window, and write every tool call, tagged, to one JSON file.
 * metrics.js reads that file, so every number in a report comes from the same parse.
 *
 *   node transcripts.js --out calls.json                    last week (Monday to Monday, local time)
 *   node transcripts.js --from 2026-10-19 --to 2026-10-26 --out calls.json   (--to is exclusive)
 *   node transcripts.js --days 7 --out calls.json
 *   node transcripts.js --check <session id start> [window]  the cross-check: that session's tool calls in the
 *     window, counted by a plain reader with none of the rules below. It should equal the session's `calls` in
 *     metrics.txt; a whole-file grep does not (it counts replays, subagents and other weeks).
 *   options: --config <file>  --match <folder text> (repeatable)  --projects <dir, default ~/.claude/projects>
 *
 * The rules (see references/checks-agent-time.md):
 * - A hand-back is Claude Code's <task-notification>: a queue-operation enqueue, a queued_command attachment or a
 *   user record. The same text within two minutes is one hand-back. Its <tool-use-id> (else its <task-id>) names the
 *   call that launched the task, which was a background launch whatever its input said. An id that is no main-thread
 *   call belongs to a subagent's own job and is dropped.
 * - Source: ~/.claude/projects/<encoded path>/*.jsonl for the repo and its worktrees. Main threads only
 *   (isSidechain records are subagents). A resumed session replays its history, so tool calls are
 *   de-duplicated by tool_use id.
 * - Each call: tool time = its result's timestamp minus its tool_use timestamp. `msg` is the assistant message
 *   id, so calls sent in one message share it.
 * - Tags say what a call was (a push, a sleep, a simulator tap, a browser screenshot). The mobile and web
 *   add-ons only tag when the config turns them on; the repo's own helper scripts are tagged from the config.
 * Commands and results are cut short and anything that looks like a secret is masked.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { parseArgs, windowFrom, loadConfig, run, repoRoot, redact, ms, printElapsed, stripHeredocBodies, stripLiterals } = require('./common.js');

const short = (s, n) => (s && s.length > n ? s.slice(0, n) : s || '');

/** Claude Code names a project folder after its path, with every character that is not a letter or digit as "-". */
const encodeProjectPath = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');

/**
 * Which ~/.claude/projects folders belong to this repo. With `match` texts: any folder whose name contains one.
 * Otherwise: the folder of each current worktree, and worktrees nested in a hidden folder inside it (`.claude/worktrees/x`
 * encodes as `<folder>--claude-worktrees-x`). A sibling repo (`app-two` beside `app`) does not match.
 */
function projectFolders(projectsDir, { match, worktrees }) {
  if (!fs.existsSync(projectsDir)) return [];
  const names = fs.readdirSync(projectsDir).filter((n) => fs.statSync(path.join(projectsDir, n)).isDirectory());
  if (match && match.length) return names.filter((n) => match.some((m) => n.includes(m)));
  const prefixes = worktrees.map(encodeProjectPath);
  return names.filter((n) => prefixes.some((p) => n === p || n.startsWith(`${p}--`)));
}

function worktreePaths(root) {
  try {
    return run('git', ['worktree', 'list', '--porcelain'], { cwd: root })
      .split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
  } catch { return [root]; }
}

function textOf(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  return content.map((c) => {
    if (typeof c === 'string') return c;
    if (c && c.type === 'text') return c.text || '';
    if (c && c.type === 'image') return '[image]';
    return '';
  }).join('\n');
}

/**
 * A hand-back from a background subagent or task: Claude Code marks it with origin.kind "task-notification", and its
 * text starts with <task-notification>. It is not the person, and the time before it is waiting on an agent.
 */
function isAgentNotification(d, content) {
  if (d.origin && d.origin.kind === 'task-notification') return true;
  return /^<task-notification>/.test(textOf(content).trimStart());
}

/** A human message: Claude Code marks it with origin.kind "human"; older transcripts have no origin field. */
function isHumanMessage(d, content) {
  if (d.isMeta || d.isCompactSummary) return false;
  if (/^This session is being continued from a previous conversation/.test(textOf(content).trimStart())) return false;
  if (d.origin) return d.origin.kind === 'human';
  const t = textOf(content).trimStart();
  return t.length > 0 && !/^(<task-notification>|<command-|<local-command|<system-reminder>|Caveat:|\[Request interrupted)/.test(t);
}

/**
 * Fold transcript records into tool uses, results, human messages and sessions. Pure: give it parsed records.
 * `state` carries over between files.
 */
function newState() {
  return { uses: new Map(), results: new Map(), humans: [], agentEvents: [], sessions: {}, lines: 0, mainCalls: new Map(), handBacks: new Map() };
}

/** The text of a hand-back that is not a user record (a queued one, or one attached to a turn), else null. */
function queuedHandBack(d) {
  let txt = null;
  if (d.type === 'queue-operation' && d.operation === 'enqueue') txt = textOf(d.content);
  else if (d.type === 'attachment') {
    const a = d.attachment || {};
    if (a.type === 'queued_command' && a.origin && a.origin.kind === 'task-notification') txt = textOf(a.prompt);
  }
  return txt && /^\s*<task-notification>/.test(txt) ? txt : null;
}

// The same hand-back is written two or three ways, seconds apart (at most 40 s in four weeks of real transcripts).
const SAME_HAND_BACK_MS = 120000;

/** Record one hand-back, once. It names the launching call (tool-use-id) or at least its task (task-id). */
function addHandBack(state, sid, ts, txt) {
  const key = `${sid}\n${txt.trim()}`;
  const t = ms(ts);
  const seen = state.handBacks.get(key);
  if (seen && Math.abs(t - seen.last) < SAME_HAND_BACK_MS) {
    seen.last = t;
    if (ts < seen.ev.ts) seen.ev.ts = ts;
    return;
  }
  const ev = { session: sid, ts };
  const useId = /<tool-use-id>\s*([^<\s]+)\s*<\/tool-use-id>/.exec(txt);
  const taskId = /<task-id>\s*([^<\s]+)\s*<\/task-id>/.exec(txt);
  if (useId) ev.use_id = useId[1];
  if (taskId) ev.task_id = taskId[1];
  state.handBacks.set(key, { last: t, ev });
  state.agentEvents.push(ev);
}

function addRecord(state, d, folder, file, win) {
  if (d.isSidechain) return;
  const ts = d.timestamp;
  const inWindow = Boolean(ts) && ts >= win.startIso && ts < win.endIso;
  const queued = queuedHandBack(d);
  if (queued !== null) {
    if (inWindow) addHandBack(state, d.sessionId || folder, ts, queued);
    return;
  }
  if (d.type !== 'assistant' && d.type !== 'user') return;
  // Every main-thread call, in the window or not: a hand-back can name a call launched before the window.
  if (d.type === 'assistant' && d.message && Array.isArray(d.message.content)) {
    for (const c of d.message.content) if (c && c.type === 'tool_use' && c.id) state.mainCalls.set(c.id, c.name || '');
  }
  if (!inWindow) return;
  state.lines++;
  const sid = d.sessionId || folder;
  const meta = state.sessions[sid] || (state.sessions[sid] = {
    folder, cwd: d.cwd || null, branch: d.gitBranch || null, first: ts, last: ts, n_use: 0, n_human: 0, files: new Set(),
  });
  meta.files.add(file);
  if (ts < meta.first) meta.first = ts;
  if (ts > meta.last) meta.last = ts;
  if (d.cwd && !meta.cwd) meta.cwd = d.cwd;
  if (d.gitBranch) meta.branch = d.gitBranch;
  const msg = d.message || {};
  const content = msg.content;
  if (d.type === 'assistant') {
    if (!Array.isArray(content)) return;
    const mid = msg.id || d.requestId || d.uuid;
    for (const c of content) {
      if (!c || c.type !== 'tool_use' || !c.id || state.uses.has(c.id)) continue;
      state.uses.set(c.id, useRecord(c, { sid, folder, d, mid }));
      meta.n_use++;
    }
    return;
  }
  let isResult = false;
  if (Array.isArray(content)) {
    for (const c of content) {
      if (!c || c.type !== 'tool_result') continue;
      isResult = true;
      if (!c.tool_use_id || state.results.has(c.tool_use_id)) continue;
      let txt = textOf(c.content);
      const extra = {};
      const tur = d.toolUseResult;
      if (tur && typeof tur === 'object') {
        for (const k of ['stdout', 'stderr']) {
          if (typeof tur[k] === 'string' && tur[k]) extra[`${k}_tail`] = redact(tur[k].slice(-600));
        }
        if (tur.interrupted) extra.interrupted = true;
        if (tur.isImage) extra.image = true;
      } else if (typeof tur === 'string' && !txt) txt = tur;
      state.results.set(c.tool_use_id, { ts, txt, isError: Boolean(c.is_error), extra });
    }
  }
  if (!isResult && isAgentNotification(d, content)) {
    addHandBack(state, sid, ts, textOf(content));
    return;
  }
  if (!isResult && isHumanMessage(d, content)) {
    state.humans.push({ session: sid, ts, text: redact(short(textOf(content), 160)) });
    meta.n_human++;
  }
}

// Claude Code has written run_in_background both as a boolean and as the string "true".
const isTrue = (v) => v === true || v === 'true';

function useRecord(c, { sid, folder, d, mid }) {
  const inp = c.input || {};
  const name = c.name || '';
  const rec = { id: c.id, session: sid, folder, cwd: d.cwd || null, branch: d.gitBranch || null, msg: mid, name, ts_use: d.timestamp };
  if (name === 'Bash') {
    rec.cmd = redact(short(inp.command || '', 4000));
    rec.bg = isTrue(inp.run_in_background);
    rec.desc = short(inp.description || '', 120);
  } else if (['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) {
    rec.path = inp.file_path || inp.notebook_path || null;
  } else {
    if (typeof inp.action === 'string') rec.action = inp.action;
    if (inp.device || inp.udid) rec.device = inp.device || inp.udid;
    const slim = {};
    for (const [k, v] of Object.entries(inp)) if (!['points', 'points2', 'text', 'content', 'widget_code', 'script'].includes(k)) slim[k] = v;
    rec.input = redact(short(JSON.stringify(slim), 300));
    if ((name === 'Agent' || name === 'Task') && isTrue(inp.run_in_background)) rec.bg = true;
  }
  return rec;
}

// Commands that only read; a pattern that appears inside one (grep "git push" docs/) does not count.
const READ_CMD = /^\s*(cat|grep|rg|sed|head|tail|less|ls|wc|awk|find|echo|diff|jq|git (log|show|diff|grep|status))\b/;
// A sleep is `sleep N`, a Python `time.sleep(N)`, or a Node `setTimeout(fn, N ms)`; each in seconds.
const ECHO_TAIL = String.raw`(?:;\s*echo\s+[\w"' ]*\s*)?$`;
const SLEEP_ONLY = [
  new RegExp(String.raw`^\s*sleep\s+(\d+(?:\.\d+)?)\s*${ECHO_TAIL}`),
  new RegExp(String.raw`^\s*python3?\s+-c\s+(["'])\s*(?:import time\s*[;\n]\s*time\.sleep|from time import sleep\s*[;\n]\s*sleep)\(\s*\d+(?:\.\d+)?\s*\)\s*;?\s*\1\s*${ECHO_TAIL}`),
  new RegExp(String.raw`^\s*node\s+-e\s+(["'])\s*setTimeout\([^;]*?,\s*\d+(?:\.\d+)?\s*\)\s*;?\s*\1\s*${ECHO_TAIL}`),
];
const SLEEP_ANY = [
  { re: /(?<![\w/.-])sleep\s+(\d+(?:\.\d+)?)/g, per: 1 },
  // Python's time.sleep and asyncio.sleep are seconds; a bare sleep() is a JS helper in ms.
  { re: /(?<![\w])(?:time|asyncio)\.sleep\(\s*(\d+(?:\.\d+)?)\s*\)/g, per: 1 },
  { re: /(?<![\w.])sleep\(\s*(\d+(?:\.\d+)?)\s*\)/g, per: 1, jsMs: true },
  { re: /\bsetTimeout\([^;]*?,\s*(\d+(?:\.\d+)?)\s*\)/g, per: 1000 },
];
/** Nominal seconds of every sleep in a command. */
const sleepSeconds = (c) => {
  // A watchdog `( sleep 150; kill $P ) &` caps a command; the session does not wait for it.
  const body = c.replace(/\([^()]*\)\s*&(?!&)/g, ' ');
  // Bare sleep() is ms, unless the code imported Python's own sleep (time.sleep and asyncio.sleep are always seconds).
  const pySleep = /\bfrom\s+(?:time|asyncio)\s+import\s+[^\n;]*\bsleep\b/.test(body);
  return SLEEP_ANY.reduce((tot, { re, per, jsMs }) => tot + [...body.matchAll(re)].reduce((a, m) => a + (Number(m[1]) || 0) / (jsMs && !pySleep ? 1000 : per), 0), 0);
};
const isSleepOnly = (c) => SLEEP_ONLY.some((re) => re.test(c));
const BOUND = /\$SECONDS|-lt\s+\d|-ge\s+\d|-gt\s+\d|-le\s+\d|\(\(|date \+%s|seq \d|\{1\.\.\d|for \w+ in \d/;
// A shell loop keyword, not a flag (`--until` is a helper's own wait, bounded by its `--timeout N`).
const SHELL_LOOP = /(?<![\w-])(until|while)\b/;
const FLAG_LOOP = /--(until|while)\b/;
const OWN_TIMEOUT = /--timeout(?:=|\s+)\d/;
const UNTIL_MISS = /timed out|no match|not seen|gave up/i;
const INPUT_ACTIONS = new Set(['tap', 'swipe', 'text', 'button', 'press_key', 'touch_path', 'touch2_path', 'long_press', 'type', 'key',
  'left_click', 'right_click', 'double_click', 'triple_click', 'left_click_drag', 'scroll', 'click', 'hover', 'fill', 'select', 'drag', 'press']);

// A repo's verify script by its usual name: `npm run verify`, `npm run -s verify:plan`, `yarn verify`, `pnpm run verify:all`.
const VERIFY_CMD = /(?:^|[;&|\n]\s*)(?:npm\s+run(?:\s+(?:-s|--silent))*|yarn(?:\s+run)?|pnpm(?:\s+run)?)\s+(?:(?:-s|--silent)\s+)*verify(?::[\w:-]+)?(?=\s|$|[;&|])/;

/** Compile the config's own tags: [{ pattern, tags: [..] }] for Bash commands, and the screen-read pattern. */
function compileConfig(config = {}) {
  const addons = new Set(config.addons || []);
  const custom = (config.tags || []).map((t) => ({ re: new RegExp(t.pattern), tags: [].concat(t.tags || t.tag || []) }));
  const gate = (config.gate && config.gate.commands) || [];
  return {
    addons,
    custom,
    gate: gate.map((g) => new RegExp(g)),
    verify: ((config.verification && config.verification.commands) || []).map((g) => new RegExp(g)),
    screenRead: config.screenReads ? new RegExp(config.screenReads) : /\.(png|jpe?g|webp)$/i,
    pushFail: config.gate && config.gate.pushFailPattern ? new RegExp(config.gate.pushFailPattern) : null,
    untilMiss: config.untilMissPattern ? new RegExp(config.untilMissPattern, 'i') : UNTIL_MISS,
  };
}

/** The skill a Skill tool call names; its input is kept as a short JSON string in `rec.input`. */
function skillOf(rec) {
  try { return String((JSON.parse(rec.input || '{}').skill) || '').split(':').pop(); } catch { return ''; }
}

/**
 * Check commands by kind, across stacks: a package manager script (`npm`, `pnpm`, `yarn` or `bun`, with or without
 * `run`), make, Gradle, Maven, dotnet, swift, xcodebuild, flutter, cargo, go, and the common Python, Ruby and PHP tools.
 */
const PM = '(?:npm|pnpm|yarn|bun)(?: run)?';
const UPTO = '[^\\n|;&]*'; // the rest of one command: flags and task names before the one that matters
const CHECK_RE = {
  typecheck: new RegExp(`\\b(tsc|vue-tsc|mypy|pyright|${PM} (typecheck|type-check|tsc)|cargo check)\\b`),
  lint: new RegExp(`\\b(eslint|biome (check|lint)|ruff|golangci-lint|rubocop|swiftlint|ktlint|detekt|${PM} lint|make lint|cargo clippy|go vet)\\b`
    + `|gradlew\\b${UPTO}\\b(lint|ktlintCheck|detekt)`),
  test: new RegExp(`\\b(jest|vitest|mocha|node --test|pytest|tox|rspec|phpunit|${PM} test|make (test|check)|dotnet test|swift test|flutter test|cargo test|go test)\\b`
    + `|gradlew\\b${UPTO}(\\b(test|check)|Test\\b)|\\bmvnw?\\b${UPTO}\\b(test|verify)\\b|\\bxcodebuild\\b${UPTO}\\btest\\b`),
};

/** Tag one call. `rec` has the use and its result already merged in. */
function tagCall(rec, cfg) {
  const tags = [];
  const add = (...t) => { for (const x of t) if (!tags.includes(x)) tags.push(x); };
  const { name } = rec;
  const body = `${rec.res_head || ''}${rec.res_tail || ''}`;
  const mobile = cfg.addons.has('mobile');
  const web = cfg.addons.has('web');

  if (rec.is_error && /hook error|blocked by hook/i.test(rec.res_head || '')) add('hook_refused');
  if (rec.is_error && /auto mode classifier/i.test(rec.res_head || '')) add('classifier_denied');
  if (rec.is_error && /doesn't want to proceed|user (rejected|denied)|permission (was )?denied/i.test(rec.res_head || '')) add('permission_denied');

  if (mobile && /simulator|emulator/i.test(name) && name.startsWith('mcp__')) {
    add('sim_tool');
    const a = rec.action;
    if (INPUT_ACTIONS.has(a)) add('input');
    if (a === 'screenshot') add('screenshot', 'screen_seen');
    if (a === 'launch' || a === 'open_url') add('relaunch');
  }
  if (web && name.startsWith('mcp__') && /browser|chrome|playwright|puppeteer/i.test(name)) {
    add('browser_tool');
    const a = rec.action || name.split('__').pop();
    if (INPUT_ACTIONS.has(a) || /^(browser_)?(click|type|fill|press_key|select_option|drag|hover|form_input)$/.test(a)) add('input');
    if (/screenshot/.test(a) || (rec.action === undefined && /screenshot/.test(name))) add('screenshot', 'screen_seen');
    if (/^(browser_)?(read_page|get_page_text|snapshot|find)$/.test(a) || /read_page|get_page_text|snapshot/.test(name)) add('page_read', 'screen_seen');
    if (/navigate/.test(a) || /navigate|preview_start/.test(name)) add('relaunch');
  }
  if (name === 'Skill' && skillOf(rec) === 'verify') add('verify');
  if (name === 'Read' && rec.path && (mobile || web) && cfg.screenRead.test(rec.path)) add('screen_read', 'screen_seen');

  const c = rec.cmd;
  if (name === 'Bash' && typeof c === 'string') {
    const readonly = READ_CMD.test(c);
    if (!readonly) {
      for (const t of cfg.custom) if (t.re.test(c)) add(...t.tags);
      // A gate command is a real command, not words in a heredoc body or a quoted string: a script that edits the
      // pre-push hook names `validate` many times and ran in a second, which put the gate median at 1.3 s.
      const shell = stripLiterals(c);
      if (cfg.gate.some((re) => re.test(shell))) add('gate');
      if (cfg.verify.some((re) => re.test(c)) || VERIFY_CMD.test(c)) add('verify');
    }
    if (mobile && !readonly) {
      if (/xcrun simctl|\bsimctl\b/.test(c)) {
        add('simctl');
        if (/simctl io \S+ (--\S+ )?screenshot/.test(c)) add('screenshot', 'screen_seen');
        if (/simctl (terminate|launch|boot|shutdown)/.test(c)) add('hand_relaunch');
        if (/simctl openurl/.test(c)) add('openurl');
      }
      if (/(^|[;&|\n]\s*)axe\s+(tap|swipe|type|button|key|touch|describe-ui)/.test(c)) {
        add('axe');
        if (/axe\s+describe-ui/.test(c)) add('ax_read', 'screen_seen');
        // Every input command is one input, so `axe tap ... && axe tap ...` is two. `axe touch` is a tap (or its down and up).
        const n = [...c.matchAll(/(?:^|[;&|\n]\s*)axe\s+(?:tap|swipe|type|button|key|touch)\b/g)].length;
        if (n) { add('input'); rec.inputs = n; }
      }
      if (/\badb\b/.test(c)) {
        add('adb');
        if (/adb (-s \S+ )?shell input/.test(c)) add('adb_input', 'input');
        if (/adb (-s \S+ )?(exec-out|shell) screencap/.test(c)) add('screenshot', 'screen_seen');
      }
      if (/expo run:(ios|android)|npm run (ios|android|run:ios|run:android)\b|react-native run-(ios|android)|xcodebuild|pod install|expo prebuild|npm run prebuild|gradlew\s+\S*(assemble|bundle|install)|flutter (build|run)|fastlane\s/.test(c)) {
        add('native');
        if (/run:ios|npm run ios\b|run-ios|flutter run/.test(c)) add('native_run');
        if (/xcodebuild/.test(c)) add('xcodebuild');
        if (/pod install/.test(c)) add('pod_install');
        if (/prebuild/.test(c)) add('prebuild');
        if (/gradlew/.test(c)) add('gradle');
        if (/xcodebuild[^\n]*\barchive\b|fastlane\s+\S*(beta|release|archive)|gradlew\s+\S*bundleRelease/.test(c)) add('archive');
      }
    }
    if (web && !readonly) {
      if (/\b(npm|pnpm|yarn|bun) (run )?(dev|start|serve|preview)\b|\bnext (dev|start)\b|\bvite\b(?! build)|\bnuxt dev\b|\bastro dev\b|\bremix dev\b|\bwebpack serve\b|\bng serve\b/.test(c)) add('dev_server');
      if (/\bplaywright test\b|\bcypress run\b|\bnpm (run )?(e2e|test:e2e)\b|\bwdio\b|\bpuppeteer\b/.test(c)) add('browser_test');
      if (/\bvercel( deploy)?\b|\bnetlify deploy\b|\bwrangler (pages )?deploy\b|\bfirebase hosting:channel:deploy\b|\bfly deploy\b/.test(c)) add('preview_deploy');
      if (/EADDRINUSE|address already in use|port \d+ is (already )?in use/i.test(body)) add('port_in_use');
    }
    // A push is a real command, not words in a heredoc body or a quoted string (a commit message, an echo).
    const bare = stripLiterals(c);
    if (/git push/.test(bare) && !/^\s*(cat|grep|sed|rg)\b/.test(bare)) {
      add('git_push');
      if (/--no-verify/.test(bare)) add('no_verify');
      // A pipe inside the push command itself; `> file`, `||` and a pipe after `;` or `&&` do not hide its exit code.
      if (/git push(?:(?!&&)[^\n|;])*\|(?!\|)/.test(bare)) add('piped_push');
    }
    if (CHECK_RE.typecheck.test(c)) add('typecheck');
    if (CHECK_RE.lint.test(c)) add('lint');
    if (CHECK_RE.test.test(c)) add('test');
    // Bare `yarn` installs; `yarn test` does not.
    if (/\b(npm (ci|install|i)|pnpm (i|install)|yarn( install)?(?=\s*($|[;&|)]))|bun install|pip install|bundle install|poetry install)\b/.test(c) && !readonly) add('install');
    if (isSleepOnly(c)) add('sleep_only');
    // Loops in the shell only: a heredoc body is a script for another language (a Python `while` is not a wait).
    const shellOnly = stripHeredocBodies(c);
    const shellLoop = SHELL_LOOP.test(shellOnly);
    const flagLoop = FLAG_LOOP.test(stripLiterals(c));
    if ((shellLoop || flagLoop) && !readonly) {
      add('loop');
      // `while read ...; done < file` (or fed by a pipe) ends with its input, so it is bounded.
      const fed = /\bdone\s*<|\|\s*while\s+(?:IFS=\S*\s+)?read\b/.test(shellOnly);
      const rest = fed ? shellOnly.replace(/\bwhile\s+(?:IFS=\S*\s+)?read\b/g, '') : shellOnly;
      if (shellLoop && !BOUND.test(shellOnly) && SHELL_LOOP.test(rest)) add('loop_unbounded');
      // A helper's own `--until` wait is bounded when the command gives it a `--timeout N`.
      else if (!shellLoop && !OWN_TIMEOUT.test(c)) add('loop_unbounded');
    }
    // A wait for something on screen that never came: the helper timed out or found no match.
    if (!readonly && /--until\b/.test(stripLiterals(c))) {
      const out = `${body}${rec.stdout_tail || ''}${rec.stderr_tail || ''}`;
      if (cfg.untilMiss.test(out)) add('until_miss');
    }
    if (/(^|\s)timeout\s+\d/.test(c)) add('timeout_cmd');
    const nominal = Math.round(sleepSeconds(c) * 1000) / 1000;
    if (nominal) {
      rec.sleep_nominal_s = nominal;
      if (rec.is_error && /blocked|denied|refused|not allowed|hook/i.test(rec.res_head || '')) {
        rec.sleep_refused = true;
        add('refused');
      }
    }
  }
  // QA: the agent drives or watches a device or a browser, builds for one, or waits.
  const QA = ['sim_tool', 'simctl', 'axe', 'adb', 'native', 'screen_read', 'browser_tool', 'browser_test', 'dev_server',
    'preview_deploy', 'helper', 'screenshot', 'sleep_only', 'qa'];
  if ((mobile || web || tags.includes('qa')) && tags.some((t) => QA.includes(t))) add('qa');
  return tags;
}

// What a launch's result says its task id is, per tool.
const TASK_ID = {
  Bash: /(?:running in background with ID: |moved to the background \(ID: )([\w-]+)/,
  Monitor: /Monitor started \(task ([\w-]+)/,
  Agent: /agentId:\s*([\w-]+)/,
  Task: /agentId:\s*([\w-]+)/,
  Workflow: /Task ID: ([\w-]+)/,
};

/**
 * Tie each hand-back to its launch: fill in a missing call id from the task id, drop one that no main-thread call
 * made, and mark every named call as a background launch. Changes `state.agentEvents` and `calls`.
 */
function matchHandBacks(state, calls) {
  const byId = new Map(calls.map((r) => [r.id, r]));
  const byTask = new Map();
  for (const r of calls) {
    const res = state.results.get(r.id);
    const m = res && TASK_ID[r.name] && TASK_ID[r.name].exec(res.txt.slice(0, 600));
    if (m) byTask.set(m[1], r.id);
  }
  state.agentEvents = state.agentEvents.filter((e) => {
    if (!e.use_id && byTask.has(e.task_id)) e.use_id = byTask.get(e.task_id);
    if (!e.use_id) return true;
    if (!state.mainCalls.has(e.use_id)) return false;
    e.tool = state.mainCalls.get(e.use_id);
    const call = byId.get(e.use_id);
    if (call) call.bg = true;
    return true;
  });
}

/** Pair uses with results, tag them, and sort by time. */
function buildCalls(state, cfg) {
  const calls = [];
  for (const [id, use] of state.uses) {
    const r = state.results.get(id);
    const rec = { ...use };
    if (r) {
      rec.ts_res = r.ts;
      rec.tool_s = Math.round((ms(r.ts) - ms(use.ts_use))) / 1000;
      rec.res_head = redact(short(r.txt, 1200));
      rec.res_tail = r.txt.length > 1200 ? redact(r.txt.slice(-800)) : '';
      rec.is_error = r.isError;
      Object.assign(rec, r.extra);
      // A background agent's launch result names its id; a later call that names it reads the result back.
      if (use.name === 'Agent' || use.name === 'Task') {
        const id = /agentId:\s*([\w-]+)/.exec(r.txt);
        if (id) rec.agent_id = id[1];
        if (/^\s*Async agent launched/.test(r.txt)) rec.bg = true;
      }
    } else {
      Object.assign(rec, { ts_res: null, tool_s: null, res_head: '', res_tail: '', is_error: null });
    }
    rec.tags = tagCall(rec, cfg);
    calls.push(rec);
  }
  calls.sort((a, b) => (a.ts_use < b.ts_use ? -1 : a.ts_use > b.ts_use ? 1 : 0));
  matchHandBacks(state, calls);
  return calls;
}

async function readFile(state, file, folder, win) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"') && !line.includes('<task-notification>')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    addRecord(state, d, folder, path.basename(file), win);
  }
}

/**
 * The cross-check: main-thread tool_use ids in the window, with no de-duplication rules beyond the id itself. A forked or
 * resumed session's file starts with the parent session's lines (another sessionId); those are the parent's calls, and
 * the main reader counts them there, so they are left out here too.
 */
async function rawCount(file, win) {
  const own = path.basename(file).replace(/\.jsonl$/, '');
  const ids = new Set();
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"tool_use"')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.type !== 'assistant' || d.isSidechain) continue;
    if (d.sessionId && d.sessionId !== own) continue;
    const t = Date.parse(d.timestamp);
    if (!(t >= win.start.getTime() && t < win.end.getTime())) continue;
    for (const c of (d.message && d.message.content) || []) if (c && c.type === 'tool_use') ids.add(c.id);
  }
  return ids.size;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out && !args.check) throw new Error('give --out <calls.json>');
  const win = windowFrom(args);
  const config = loadConfig(args);
  const cfg = compileConfig(config);
  const root = repoRoot() || process.cwd();
  const projectsDir = path.resolve(String(args.projects || path.join(os.homedir(), '.claude', 'projects')));
  const match = [].concat(args.match || (config.transcripts && config.transcripts.match) || []);
  const folders = projectFolders(projectsDir, { match, worktrees: worktreePaths(root) });
  const files = [];
  for (const f of folders) {
    const dir = path.join(projectsDir, f);
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.jsonl')) continue;
      const p = path.join(dir, n);
      if (fs.statSync(p).mtimeMs >= win.start.getTime()) files.push({ p, folder: f });
    }
  }
  files.sort((a, b) => fs.statSync(a.p).mtimeMs - fs.statSync(b.p).mtimeMs);
  if (args.check) {
    const mine = files.filter((f) => path.basename(f.p).startsWith(String(args.check)));
    if (!mine.length) throw new Error(`no transcript for session ${args.check} in the window`);
    let n = 0;
    for (const f of mine) n += await rawCount(f.p, win);
    console.log(`session ${args.check}: ${n} tool calls in ${win.from} to ${win.to} (compare with its calls in metrics.txt)`);
    return;
  }
  const state = newState();
  for (const { p, folder } of files) await readFile(state, p, folder, win);
  const calls = buildCalls(state, cfg);
  for (const s of Object.values(state.sessions)) s.files = [...s.files].sort();
  const out = {
    window: { from: win.from, to: win.to, start_utc: win.startIso, end_utc: win.endIso },
    addons: [...cfg.addons],
    folders,
    files: files.map((f) => path.relative(projectsDir, f.p)),
    sessions: state.sessions,
    humans: state.humans.sort((a, b) => (a.ts < b.ts ? -1 : 1)),
    agent_events: state.agentEvents.sort((a, b) => (a.ts < b.ts ? -1 : 1)),
    calls,
    counts: { lines_in_window: state.lines, tool_uses: state.uses.size, results: state.results.size, humans: state.humans.length },
  };
  fs.writeFileSync(String(args.out), JSON.stringify(out));
  console.log(`${JSON.stringify(out.counts)} sessions: ${Object.keys(state.sessions).length} files: ${files.length} folders: ${folders.length}`);
  if (!folders.length) console.log(`No transcript folders matched. Looked in ${projectsDir} for ${match.length ? match.join(', ') : 'this repo\'s worktrees'}.`);
}

if (require.main === module) main().then(() => printElapsed(), (e) => { console.error(e.message); printElapsed(); process.exit(1); });

module.exports = { sleepSeconds, isSleepOnly, rawCount, encodeProjectPath, projectFolders, isHumanMessage, isAgentNotification, newState, addRecord, buildCalls, tagCall, compileConfig, textOf };
