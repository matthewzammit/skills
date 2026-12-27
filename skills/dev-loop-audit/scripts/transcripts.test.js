// Run with: node --test skills/dev-loop-audit/scripts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sleepSeconds, isSleepOnly, rawCount, encodeProjectPath, projectFolders, newState, addRecord, buildCalls, compileConfig, tagCall } = require('./transcripts.js');

const win = { startIso: '2026-10-19T00:00:00.000Z', endIso: '2026-10-26T00:00:00.000Z' };
const use = (id, ts, name, input, extra = {}) => ({
  type: 'assistant', sessionId: 's1', timestamp: ts, cwd: '/r', gitBranch: 'main',
  message: { id: extra.msg || `m-${id}`, content: [{ type: 'tool_use', id, name, input }] }, ...extra.record,
});
const result = (id, ts, text, isError = false) => ({
  type: 'user', sessionId: 's1', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }] },
});
const human = (ts, text, extra = {}) => ({ type: 'user', sessionId: 's1', timestamp: ts, origin: { kind: 'human' }, message: { content: text }, ...extra });

function parse(records, config = {}) {
  const state = newState();
  for (const r of records) addRecord(state, r, 'folder', 'f.jsonl', win);
  return { state, calls: buildCalls(state, compileConfig(config)) };
}

test('Claude Code encodes a project folder from its path', () => {
  assert.strictEqual(encodeProjectPath('/Users/me/dev/my.app'), '-Users-me-dev-my-app');
});

test('projectFolders: match texts, or the worktrees and folders nested in them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-loop-audit-'));
  for (const n of ['-Users-me-app', '-Users-me-app--claude-worktrees-x', '-Users-me-app-two', '-Users-me-application', '-Users-me-other']) fs.mkdirSync(path.join(dir, n));
  assert.deepStrictEqual(projectFolders(dir, { worktrees: ['/Users/me/app'] }).sort(), ['-Users-me-app', '-Users-me-app--claude-worktrees-x']);
  assert.deepStrictEqual(projectFolders(dir, { match: ['other'], worktrees: [] }), ['-Users-me-other']);
});

test('pairs uses with results, de-duplicates replays, skips subagents and records outside the window', () => {
  const recs = [
    use('a', '2026-10-20T10:00:00.000Z', 'Bash', { command: 'ls' }),
    result('a', '2026-10-20T10:00:02.500Z', 'out'),
    use('a', '2026-10-21T10:00:00.000Z', 'Bash', { command: 'ls' }), // a resumed session replays it
    use('b', '2026-10-20T11:00:00.000Z', 'Bash', { command: 'pwd' }, { record: { isSidechain: true } }),
    use('c', '2026-10-18T11:00:00.000Z', 'Bash', { command: 'pwd' }),
  ];
  const { calls } = parse(recs);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].tool_s, 2.5);
  assert.strictEqual(calls[0].res_head, 'out');
});

test('counts human messages, not tool results, meta records or context summaries', () => {
  const { state } = parse([
    human('2026-10-20T09:00:00.000Z', 'please fix it'),
    human('2026-10-20T09:01:00.000Z', 'x', { isMeta: true }),
    human('2026-10-20T09:02:00.000Z', 'This session is being continued from a previous conversation that ran out of context.'),
    { type: 'user', sessionId: 's1', timestamp: '2026-10-20T09:03:00.000Z', message: { content: 'old transcript, no origin' } },
    result('z', '2026-10-20T09:04:00.000Z', 'r'),
  ]);
  assert.strictEqual(state.humans.length, 2);
});

test('core tags: push, sleeps, loops, hooks', () => {
  const cfg = compileConfig({});
  const t = (cmd, extra = {}) => tagCall({ name: 'Bash', cmd, ...extra }, cfg);
  assert.ok(t('git push origin main | tail -3').includes('piped_push'));
  assert.ok(!t('git push > $f 2>&1; echo "exit $?"; tail -3 $f').includes('piped_push'));
  assert.ok(!t('git push || echo failed').includes('piped_push'));
  assert.ok(t('git push origin main 2>&1 | tail -3').includes('piped_push'));
  assert.ok(!t('git push && git log | head -1').includes('piped_push'));
  assert.ok(t('git push --no-verify').includes('no_verify'));
  assert.ok(!t("python3 - <<'EOF'\nwhile True:\n    break\nEOF\necho ok").includes('loop'));
  assert.ok(t('sleep 5').includes('sleep_only'));
  assert.ok(t('until curl -s localhost:3000; do sleep 1; done').includes('loop_unbounded'));
  assert.ok(!t('for i in $(seq 1 30); do until x; do :; done; done').includes('loop_unbounded'));
  assert.ok(t('grep -n "git push" docs/x.md').includes('git_push') === false);
  assert.ok(t('npm test', { is_error: true, res_head: 'PreToolUse:Bash hook error: no' }).includes('hook_refused'));
  const rec = { name: 'Bash', cmd: 'npm run build && sleep 10 && sleep 2' };
  tagCall(rec, cfg);
  assert.strictEqual(rec.sleep_nominal_s, 12);
});

test('mobile tags only with the mobile add-on', () => {
  const off = compileConfig({});
  const on = compileConfig({ addons: ['mobile'] });
  const tap = { name: 'mcp__Claude_Code_iOS_Simulator__control', action: 'tap' };
  assert.deepStrictEqual(tagCall({ ...tap }, off), []);
  assert.deepStrictEqual(tagCall({ ...tap }, on).sort(), ['input', 'qa', 'sim_tool']);
  assert.ok(tagCall({ name: 'Bash', cmd: 'xcrun simctl io booted screenshot /tmp/a.png' }, on).includes('screen_seen'));
  assert.ok(tagCall({ name: 'Bash', cmd: 'npx expo run:ios --device X' }, on).includes('native_run'));
  assert.ok(tagCall({ name: 'Read', path: '/tmp/shot.png' }, on).includes('screen_seen'));
});

test('web tags only with the web add-on', () => {
  const on = compileConfig({ addons: ['web'] });
  assert.ok(tagCall({ name: 'mcp__Claude_Browser__computer', action: 'left_click' }, on).includes('input'));
  assert.ok(tagCall({ name: 'mcp__Claude_Browser__computer', action: 'screenshot' }, on).includes('screen_seen'));
  assert.ok(tagCall({ name: 'mcp__playwright__browser_click' }, on).includes('input'));
  assert.ok(tagCall({ name: 'mcp__Claude_Browser__read_page' }, on).includes('page_read'));
  assert.ok(tagCall({ name: 'Bash', cmd: 'npm run dev' }, on).includes('dev_server'));
  assert.ok(tagCall({ name: 'Bash', cmd: 'npx playwright test' }, on).includes('browser_test'));
  assert.ok(!tagCall({ name: 'Bash', cmd: 'npx vite build' }, on).includes('dev_server'));
});

test('the config adds the repo\'s own helpers and screen reads', () => {
  const cfg = compileConfig({
    addons: ['mobile'],
    screenReads: 'shot.*\\.png$',
    gate: { commands: ['npm run validate'] },
    tags: [{ pattern: 'npm run shot', tags: ['screenshot', 'shot'] }, { pattern: 'npm run up', tags: ['helper', 'helper_start'] }],
  });
  assert.deepStrictEqual(tagCall({ name: 'Bash', cmd: 'npm run shot' }, cfg).sort(), ['qa', 'screenshot', 'shot']);
  assert.ok(tagCall({ name: 'Bash', cmd: 'npm run up' }, cfg).includes('helper_start'));
  assert.ok(tagCall({ name: 'Bash', cmd: 'npm run validate' }, cfg).includes('gate'));
  assert.ok(tagCall({ name: 'Bash', cmd: 'X=1 npm run validate > /tmp/v.log 2>&1; echo "validate exit $?"' }, cfg).includes('gate'));
  assert.ok(!tagCall({ name: 'Bash', cmd: "python3 - <<'EOF'\ns = s.replace('npm run validate', 'npm run validate -- --x')\nEOF" }, cfg).includes('gate'));
  assert.ok(!tagCall({ name: 'Bash', cmd: 'git commit -m "skip npm run validate after a pass"' }, cfg).includes('gate'));
  assert.ok(!tagCall({ name: 'Read', path: '/tmp/figma.png' }, cfg).includes('screen_seen'));
  assert.ok(!tagCall({ name: 'Bash', cmd: 'grep "npm run shot" README.md' }, cfg).includes('shot'));
});

test('rawCount, the cross-check, counts main-thread calls in the window once each', async () => {
  const lines = [
    use('a', '2026-10-20T10:00:00Z', 'Bash', { command: 'ls' }),
    use('a', '2026-10-20T10:00:00Z', 'Bash', { command: 'ls' }), // replayed on resume
    use('b', '2026-10-20T10:01:00Z', 'Read', {}),
    use('c', '2026-10-20T10:02:00Z', 'Bash', {}, { record: { isSidechain: true } }),
    use('d', '2026-10-27T10:00:00Z', 'Bash', {}), // after the window
    use('e', '2026-10-20T10:03:00Z', 'Bash', {}, { record: { sessionId: 's0' } }), // the parent's line in a fork
  ];
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dev-loop-audit-')), 's1.jsonl');
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n'));
  const w = { start: new Date(win.startIso), end: new Date(win.endIso) };
  assert.strictEqual(await rawCount(file, w), 2);
});

const mobile = { addons: ['mobile'] };
const tagsOf = (cmd, config = mobile) => parse([use('x', '2026-10-20T10:00:00.000Z', 'Bash', { command: cmd }), result('x', '2026-10-20T10:00:01.000Z', 'ok')], config).calls[0];

test('axe touch is an input, and every input command in one call counts', () => {
  const touch = tagsOf('axe touch -x 10 -y 20 --down --up --udid ABC');
  assert.ok(touch.tags.includes('input') && touch.tags.includes('axe'));
  assert.strictEqual(touch.inputs, 1);
  const two = tagsOf('axe tap -x 1 -y 2 --udid A && axe tap -x 3 -y 4 --udid A');
  assert.strictEqual(two.inputs, 2);
  const mixed = tagsOf('axe tap -x 1 -y 2 --udid A; axe describe-ui --udid A');
  assert.strictEqual(mixed.inputs, 1);
  assert.ok(mixed.tags.includes('ax_read'));
});

test('a subagent hand-back is recorded apart from the person', () => {
  const { state } = parse([
    human('2026-10-20T09:00:00.000Z', 'go'),
    { type: 'user', sessionId: 's1', timestamp: '2026-10-20T09:05:00.000Z', origin: { kind: 'task-notification' }, message: { content: '<task-notification>done</task-notification>' } },
    { type: 'user', sessionId: 's1', timestamp: '2026-10-20T09:06:00.000Z', message: { content: '<task-notification>old shape, no origin</task-notification>' } },
  ]);
  assert.strictEqual(state.humans.length, 1);
  assert.strictEqual(state.agentEvents.length, 2);
});

test('a background Agent call keeps its agent id, and its hand-back names the call', () => {
  const { state } = parse([
    { type: 'assistant', sessionId: 's1', timestamp: '2026-10-20T09:00:00.000Z', message: { id: 'm1', content: [
      { type: 'tool_use', id: 'toolu_A', name: 'Agent', input: { description: 'loop', prompt: 'x', run_in_background: 'true' } },
      { type: 'tool_use', id: 'toolu_B', name: 'Agent', input: { description: 'fg', prompt: 'y' } },
    ] } },
    { type: 'user', sessionId: 's1', timestamp: '2026-10-20T09:00:01.000Z', message: { content: [
      { type: 'tool_result', tool_use_id: 'toolu_A', content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: aaf086 (internal ID)' }] },
    ] } },
    { type: 'user', sessionId: 's1', timestamp: '2026-10-20T09:05:00.000Z', origin: { kind: 'task-notification' },
      message: { content: '<task-notification>\n<task-id>aaf086</task-id>\n<tool-use-id>toolu_A</tool-use-id>\n</task-notification>' } },
  ]);
  const calls = buildCalls(state, compileConfig({}));
  const a = calls.find((c) => c.id === 'toolu_A');
  assert.strictEqual(a.bg, true);
  assert.strictEqual(a.agent_id, 'aaf086');
  assert.ok(!calls.find((c) => c.id === 'toolu_B').bg);
  assert.strictEqual(state.agentEvents[0].use_id, 'toolu_A');
});

test('check commands are tagged across stacks, not only npm', () => {
  const kind = (cmd) => tagsOf(cmd, {}).tags.filter((t) => ['typecheck', 'lint', 'test', 'install'].includes(t));
  for (const cmd of ['pnpm test', 'yarn test', 'bun run test', 'bun test', 'make test', 'make check', './gradlew test',
    './gradlew :app:testDebugUnitTest', './gradlew check', 'mvn -q verify', './mvnw test', 'dotnet test', 'swift test',
    'xcodebuild -scheme App -destination "platform=iOS Simulator,name=X" test', 'flutter test', 'cargo test', 'go test ./...',
    'pytest -q', 'tox -e py312', 'bundle exec rspec', 'vendor/bin/phpunit', 'npm test']) {
    assert.deepStrictEqual(kind(cmd), ['test'], cmd);
  }
  for (const cmd of ['pnpm lint', 'yarn run lint', 'bun run lint', 'make lint', 'cargo clippy', 'go vet ./...', 'ruff check .', './gradlew lint']) {
    assert.deepStrictEqual(kind(cmd), ['lint'], cmd);
  }
  for (const cmd of ['pnpm typecheck', 'yarn tsc', 'cargo check']) assert.deepStrictEqual(kind(cmd), ['typecheck'], cmd);
  assert.deepStrictEqual(kind('yarn'), ['install']);
  for (const cmd of ['xcodebuild -scheme MyTests build', './gradlew assembleDebug', 'make build', 'cat test.txt']) {
    assert.deepStrictEqual(kind(cmd), [], cmd);
  }
});

test('git push inside a heredoc body or a quoted string is not a push', () => {
  assert.ok(tagsOf('git push origin main').tags.includes('git_push'));
  assert.ok(!tagsOf("python3 - <<'EOF'\nprint('run git push later')\nEOF").tags.includes('git_push'));
  assert.ok(!tagsOf('git commit -m "docs: say git push first"').tags.includes('git_push'));
  assert.ok(!tagsOf('echo \'git push | tail\'').tags.includes('piped_push'));
  // the opener line and what follows the heredoc are still real
  assert.ok(tagsOf("python3 - <<'EOF' && git push\nprint(1)\nEOF").tags.includes('git_push'));
  assert.ok(tagsOf("python3 - <<'EOF'\ntext\nEOF\ngit push origin main | tail -3").tags.includes('piped_push'));
});

test('a while-read loop fed by a file is bounded; a bare while is not', () => {
  const bounded = tagsOf('while read -r l; do echo "$l"; done < list.txt');
  assert.ok(bounded.tags.includes('loop') && !bounded.tags.includes('loop_unbounded'));
  assert.ok(!tagsOf('cat list | while IFS= read -r l; do echo "$l"; done').tags.includes('loop_unbounded'));
  assert.ok(tagsOf('while ! curl -s localhost:3000; do sleep 2; done').tags.includes('loop_unbounded'));
  assert.ok(tagsOf('while read x; do y; done < f; until ok; do sleep 1; done').tags.includes('loop_unbounded'));
});

test('a helper\'s own --until wait is bounded by its --timeout flag', () => {
  const t = (cmd) => tagCall({ name: 'Bash', cmd }, compileConfig({}));
  assert.ok(!t('npm run sim:ui -- --until "Home" --timeout 90').includes('loop_unbounded'));
  assert.ok(!t('npm run sim:ui -- --until=Home --timeout=90').includes('loop_unbounded'));
  assert.ok(t('npm run sim:ui -- --until Home').includes('loop_unbounded'));
  // A --timeout on a command inside a real shell loop does not bound the loop.
  assert.ok(t('until npm run check -- --timeout 5; do sleep 1; done').includes('loop_unbounded'));
});

test('python and node sleeps count as sleeps, and as sleep-only when that is the whole command', () => {
  const t = (cmd) => { const rec = { name: 'Bash', cmd }; return { tags: tagCall(rec, compileConfig({})), s: rec.sleep_nominal_s }; };
  assert.deepStrictEqual(t('python3 -c "import time; time.sleep(20)"'), { tags: ['sleep_only'], s: 20 });
  assert.deepStrictEqual(t("python -c 'from time import sleep; sleep(1.5)'"), { tags: ['sleep_only'], s: 1.5 });
  assert.deepStrictEqual(t('node -e "setTimeout(() => {}, 15000)"'), { tags: ['sleep_only'], s: 15 });
  const chained = t('npm run build && python3 -c "import time; time.sleep(5)" && sleep 2');
  assert.ok(!chained.tags.includes('sleep_only'));
  assert.strictEqual(chained.s, 7);
  assert.strictEqual(sleepSeconds('node -e "setTimeout(r, 2500)"'), 2.5);
  assert.ok(isSleepOnly('sleep 5') && !isSleepOnly('python3 -c "import time; time.sleep(5); print(1)"'));
});

test('JS sleeps count in milliseconds; shell and python sleeps stay seconds', () => {
  assert.strictEqual(sleepSeconds('node -e "const sleep = (ms) => new Promise(r => setTimeout(r, ms)); await sleep(1000)"'), 1);
  assert.strictEqual(sleepSeconds('node -e "async function f(){ await sleep(1000); sleep(500) }"'), 1.5);
  assert.strictEqual(sleepSeconds('node -e "setTimeout(() => {}, 2000)"'), 2);
  assert.strictEqual(sleepSeconds('sleep 30'), 30);
  assert.strictEqual(sleepSeconds('python3 -c "import time; time.sleep(30)"'), 30);
  assert.strictEqual(sleepSeconds("python3 -c 'from time import sleep; sleep(30)'"), 30);
  assert.strictEqual(sleepSeconds('python3 -c "import asyncio; asyncio.run(asyncio.sleep(3))"'), 3);
  // A python heredoc that writes a JS file: the sleep(1200) inside is JS, so 1.2 s.
  assert.strictEqual(sleepSeconds("python3 - <<'EOF'\nopen('t.js','w').write('sleep(1200);tapLabel(1)')\nEOF"), 1.2);
});

test('a watchdog sleep in a backgrounded subshell is not a wait', () => {
  assert.strictEqual(sleepSeconds('run.sh & P=$!; ( sleep 150; kill $P 2>/dev/null ) &'), 0);
  assert.strictEqual(sleepSeconds('run.sh & P=$!; ( sleep 150; kill $P ) & sleep 5; wait $P'), 5);
});

test('the verify tag matches npm, yarn and pnpm verify scripts and the verify skill', () => {
  const t = (cmd) => tagCall({ name: 'Bash', cmd }, compileConfig({}));
  for (const c of ['npm run verify', 'npm run -s verify:plan', 'npm run --silent verify:plan -- --staged', 'npm run verify:all && git commit', 'yarn verify', 'yarn verify:plan', 'pnpm verify', 'pnpm run verify:x']) {
    assert.ok(t(c).includes('verify'), c);
  }
  for (const c of ['npm run verify-setup', 'npm run lint', 'echo npm run verify', 'npm run unverified']) assert.ok(!t(c).includes('verify'), c);
  const skill = (s) => tagCall({ name: 'Skill', input: JSON.stringify({ skill: s }) }, compileConfig({}));
  assert.ok(skill('verify').includes('verify') && skill('my-plugin:verify').includes('verify'));
  assert.ok(!skill('verify-setup').includes('verify'));
});

test('an --until wait that timed out or matched nothing is an until miss; the pattern can be set in the config', () => {
  const t = (cmd, res, config = {}) => tagCall({ name: 'Bash', cmd, res_head: res }, compileConfig(config));
  assert.ok(t('npm run sim:ui -- --until "Home" --timeout 90', 'timed out after 90 s waiting for "Home"').includes('until_miss'));
  assert.ok(t('npm run sim:ui -- --until Home --timeout 9', 'Gave up: not seen').includes('until_miss'));
  assert.ok(!t('npm run sim:ui -- --until Home --timeout 9', 'found Home after 3 s').includes('until_miss'));
  assert.ok(!t('npm run sim:ui', 'timed out').includes('until_miss'));
  assert.ok(t('npm run sim:ui -- --until Home --timeout 9', 'WAIT FAILED', { untilMissPattern: 'wait failed' }).includes('until_miss'));
});

test('the config\'s verify commands get the verify tag', () => {
  const cfg = compileConfig({ verification: { commands: ['npm run verify'] } });
  assert.ok(tagCall({ name: 'Bash', cmd: 'npm run verify -- --fast' }, cfg).includes('verify'));
  assert.ok(!tagCall({ name: 'Bash', cmd: 'npm run build' }, cfg).includes('verify'));
  assert.ok(tagCall({ name: 'Bash', cmd: './scripts/check-all.sh' }, compileConfig({ verification: { commands: ['check-all'] } })).includes('verify'));
  assert.ok(!tagCall({ name: 'Bash', cmd: './scripts/check-all.sh' }, compileConfig({})).includes('verify'));
});

const note = (useId, extra = '') => `<task-notification>\n<task-id>t-${useId}</task-id>\n${useId ? `<tool-use-id>${useId}</tool-use-id>\n` : ''}${extra}<status>completed</status>\n</task-notification>`;
const queued = (ts, text, operation = 'enqueue') => ({ type: 'queue-operation', operation, sessionId: 's1', timestamp: ts, content: text });
const attached = (ts, text) => ({ type: 'attachment', sessionId: 's1', timestamp: ts, attachment: { type: 'queued_command', prompt: text, origin: { kind: 'task-notification' } } });
const userBack = (ts, text) => ({ type: 'user', sessionId: 's1', timestamp: ts, origin: { kind: 'task-notification' }, message: { content: text } });
const launch = (id, name = 'Bash', input = { command: 'npm test' }) => use(id, '2026-10-20T09:00:00.000Z', name, input);

test('a queued or attached hand-back counts, a delivery or another queued message does not', () => {
  const { state } = parse([
    launch('a'), launch('b'),
    queued('2026-10-20T09:05:00.000Z', note('a')),
    queued('2026-10-20T09:05:01.000Z', note('a'), 'remove'),
    attached('2026-10-20T09:06:00.000Z', note('b')),
    queued('2026-10-20T09:07:00.000Z', 'a message the person typed while the agent worked'),
    { type: 'attachment', sessionId: 's1', timestamp: '2026-10-20T09:08:00.000Z', attachment: { type: 'prompt_snapshot', prompt: note('a') } },
  ]);
  assert.deepStrictEqual(state.agentEvents.map((e) => e.use_id), ['a', 'b']);
});

test('one hand-back written twice counts once, at its first time; the same text hours later counts again', () => {
  const { state } = parse([
    launch('a'),
    queued('2026-10-20T09:05:00.000Z', note('a')),
    attached('2026-10-20T09:05:00.001Z', note('a')),
    userBack('2026-10-20T09:05:40.000Z', note('a')),
    queued('2026-10-20T11:00:00.000Z', note('a')),
  ]);
  assert.deepStrictEqual(state.agentEvents.map((e) => e.ts), ['2026-10-20T09:05:00.000Z', '2026-10-20T11:00:00.000Z']);
});

test('a hand-back marks its call as a background launch and names the tool; a subagent\'s own job is dropped', () => {
  const { state, calls } = parse([
    launch('a'), launch('g', 'Agent', { description: 'x', prompt: 'y' }),
    use('early', '2026-10-18T09:00:00.000Z', 'Bash', { command: 'sleep 1' }), // launched before the window
    queued('2026-10-20T09:05:00.000Z', note('a')),
    queued('2026-10-20T09:06:00.000Z', note('g')),
    queued('2026-10-20T09:07:00.000Z', note('toolu_of_a_subagent')),
    queued('2026-10-20T09:08:00.000Z', note('early')),
    userBack('2026-10-20T09:09:00.000Z', '<task-notification>old shape, no id</task-notification>'),
  ]);
  assert.ok(calls.every((c) => c.bg));
  assert.deepStrictEqual(state.agentEvents.map((e) => e.tool), ['Bash', 'Agent', 'Bash', undefined]);
});

test('a hand-back with only a task id finds the launch that printed it', () => {
  const { state } = parse([
    use('m', '2026-10-20T09:00:00.000Z', 'Monitor', { command: 'tail -f log' }),
    result('m', '2026-10-20T09:00:01.000Z', 'Monitor started (task b12, expires in 10m)'),
    queued('2026-10-20T09:05:00.000Z', '<task-notification>\n<task-id>b12</task-id>\n<event>ready</event>\n</task-notification>'),
  ]);
  assert.strictEqual(state.agentEvents[0].use_id, 'm');
  assert.strictEqual(state.agentEvents[0].tool, 'Monitor');
});
