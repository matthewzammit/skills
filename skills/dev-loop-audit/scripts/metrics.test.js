// Run with: node --test skills/dev-loop-audit/scripts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readyClipped, compute, trendRow, appendTrend, unionMin, shape, timeShape, TREND_COLUMNS } = require('./metrics.js');

const t = (sec) => new Date(Date.UTC(2026, 9, 20, 10, 0, 0) + sec * 1000).toISOString();
let n = 0;
const call = (startS, endS, extra = {}) => ({
  id: `c${n++}`, session: extra.session || 'sess-0001', msg: extra.msg || `m${n}`, name: 'Bash', ts_use: t(startS),
  ts_res: endS == null ? null : t(endS), tool_s: endS == null ? null : endS - startS, tags: [], ...extra,
});
const data = (calls, humans = [], addons = ['mobile']) => ({
  window: { from: '2026-10-19', to: '2026-10-26', start_utc: '2026-10-19T00:00:00.000Z', end_utc: '2026-10-26T00:00:00.000Z' },
  addons, calls, humans, counts: {}, sessions: { 'sess-0001': { folder: 'f', branch: 'main', n_human: humans.length } },
});

test('wall time is the union of intervals, not their sum', () => {
  assert.strictEqual(unionMin([{ t0: 0, t1: 60000 }, { t0: 30000, t1: 90000 }, { t0: 120000, t1: 180000 }]), 2.5);
});

test('model time skips gaps over 10 minutes and gaps with a human message', () => {
  const M = compute(data([
    call(0, 10), call(40, 50), // 30 s gap: counted
    call(1000, 1010), // 950 s gap: too long
    call(1100, 1110), // 90 s gap, but a human wrote at 1050
    call(1200, 1210), // 90 s: counted
  ], [{ session: 'sess-0001', ts: t(1050) }]));
  assert.strictEqual(M.agent.model_min, 2);
  assert.strictEqual(M.agent.calls, 5);
});

test('check steps: input to the first screen seen, batched when the look shares the message', () => {
  const M = compute(data([
    call(0, 2, { msg: 'A', tags: ['input', 'qa'] }),
    call(2, 5, { msg: 'A', tags: ['screenshot', 'qa'] }),
    call(5, 6, { msg: 'A', tags: ['screen_seen', 'qa'] }), // seen 6 s after the tap
    call(20, 22, { msg: 'B', tags: ['input', 'qa'] }),
    call(30, 34, { msg: 'C', tags: ['screen_seen', 'screenshot', 'qa'] }), // seen 14 s after, not batched
  ]));
  assert.strictEqual(M.qa.inputs, 2);
  assert.strictEqual(M.qa.check_steps_n, 2);
  assert.strictEqual(M.qa.check_step_batched_median_s, 6);
  assert.strictEqual(M.qa.check_step_unbatched_median_s, 14);
  assert.strictEqual(M.qa.batched_step_share, 0.5);
});

test('a retry is the same failed command run again soon after', () => {
  const M = compute(data([
    call(0, 5, { cmd: 'npm test', is_error: true, res_head: 'Exit code 1' }),
    call(10, 15, { cmd: 'npm test' }),
    call(20, 25, { cmd: 'npm run build' }),
    call(30, 35, { cmd: 'npm run build' }), // the first one passed: not a retry
  ]));
  assert.strictEqual(M.agent.retries, 1);
});

test('pushes: refused by a hook, ran, failed', () => {
  const M = compute(data([
    call(0, 1, { cmd: 'git push | tail', tags: ['git_push', 'piped_push', 'hook_refused'], is_error: true, res_head: 'hook error' }),
    call(10, 25, { cmd: 'git push', tags: ['git_push'] }),
    call(30, 34, { cmd: 'git push', tags: ['git_push'], res_head: 'error: failed to push some refs to origin' }),
  ]));
  assert.strictEqual(M.gate.push_refused_by_hook, 1);
  assert.strictEqual(M.gate.push_ran, 2);
  assert.strictEqual(M.gate.push_failed_n, 1);
  assert.strictEqual(M.gate.push_median_s, 9.5);
});

test('setup is the QA tools\' time before the first input; cold when a build ran first', () => {
  const M = compute(data([
    call(0, 100, { tags: ['native', 'qa'] }),
    call(120, 122, { tags: ['input', 'qa'] }),
    call(5000, 5002, { tags: ['screenshot', 'qa'] }), // a new episode (over 20 min later)
    call(5600, 5610, { tags: ['helper', 'helper_start', 'qa'] }), // a quick start helper: warm; 10 min of coding before it
    call(5620, 5622, { tags: ['input', 'qa'] }),
  ]));
  assert.strictEqual(M.qa.episodes, 2);
  assert.strictEqual(M.qa.setup_median_cold_s, 100);
  assert.strictEqual(M.qa.setup_median_warm_s, 12);
  assert.strictEqual(M.qa.episode_rows[1].span_s, 620);
});

test('time waiting on the person is left out of tool and wall time', () => {
  const M = compute(data([
    call(0, 10),
    call(20, 320, { name: 'AskUserQuestion' }),
    call(330, 4330, { name: 'mcp__browser__preview_start', tags: ['qa'] }), // a permission prompt left open
    call(4340, 4350),
  ]));
  assert.strictEqual(M.agent.wall_min, round2(20 / 60));
  assert.strictEqual(M.agent.person_waits, 2);
  assert.strictEqual(M.agent.calls_over_60s, 0);
  assert.strictEqual(M.qa.wall_min, 0);
});
const round2 = (x) => Math.round(x * 10) / 10;

test('command shapes drop the cd prefix, ids and numbers', () => {
  assert.strictEqual(shape('cd /a/b && npm run test -- --shard 2'), 'npm run test -- --shard N');
  assert.strictEqual(shape('X=1; sleep 30'), 'sleep N');
  assert.strictEqual(shape('cd "/a b/c" && npm run lint'), 'npm run lint');
});

test('the trend row has one value per column, and appending replaces the same week', () => {
  const M = compute(data([call(0, 10)]), { summary: { runs: 4, failed: 1, flaky: 0, holes: 0, run_median_s: 90, billed_min: 8 } });
  const row = trendRow(M);
  assert.strictEqual(row.split(',').length, TREND_COLUMNS.length);
  assert.ok(row.startsWith('2026-10-19,7,4,1,0,0,90,'));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dev-loop-audit-')), 'trend.csv');
  appendTrend(file, row);
  appendTrend(file, row);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0], TREND_COLUMNS.join(','));
});

test('inputs: a call with several taps counts each, and a screen read in the message batches them', () => {
  const M = compute(data([
    call(0, 2, { msg: 'A', tags: ['input', 'axe', 'qa'], inputs: 3 }),
    call(2, 3, { msg: 'A', tags: ['screen_read', 'screen_seen', 'qa'] }),
    call(20, 22, { msg: 'B', tags: ['input', 'qa'] }),
  ]));
  assert.strictEqual(M.qa.inputs, 4);
  assert.strictEqual(M.qa.batched_step_share, 0.75);
  assert.strictEqual(M.qa.unbatched_inputs, 1);
  assert.strictEqual(M.per_session['sess-000'].inputs, 4);
});

test('time up to a subagent hand-back is agent wait, not model time', () => {
  const d = data([call(0, 10), call(400, 410), call(430, 440)]);
  d.agent_events = [{ session: 'sess-0001', ts: t(390) }]; // the gap 10 to 400 s ends in a hand-back at 390 s
  const M = compute(d);
  assert.strictEqual(M.agent.agent_wait_min, 6.3); // 380 s
  assert.strictEqual(M.agent.model_min, 0.5); // 10 s after the hand-back + 20 s
  const none = compute(data([call(0, 10), call(400, 410)]));
  assert.strictEqual(none.agent.agent_wait_min, 0);
});

test('agent wait is the gap where its hand-back lands, not the time from launch, and else the gap before the read-back', () => {
  // A background Agent call at 0 to 1 s, then calls at 100 and 300 s. Its own hand-back lands at 250 s, inside the
  // second gap but after another agent's hand-back at 120 s that names a different call.
  const launch = call(0, 1, { name: 'Agent', bg: true, agent_id: 'a123' });
  const d = data([launch, call(100, 110), call(300, 310), call(320, 330)]);
  d.agent_events = [{ session: 'sess-0001', ts: t(120), use_id: 'other' }, { session: 'sess-0001', ts: t(250), use_id: launch.id }];
  const M = compute(d);
  // wait: 110 to 250 s (140 s); model: 1 to 100 s (99 s, working on), 250 to 300 s (50 s) and 310 to 320 s (10 s)
  assert.strictEqual(M.agent.agent_wait_min, 2.3);
  assert.strictEqual(M.agent.model_min, 2.7); // 159 s
  assert.deepStrictEqual(M.agent.background_wait_examples.map((e) => [e.min, e.on]), [[2.3, 'agent']]);

  // No notification: the wait ends at the call that reads the result back by the agent id.
  const l2 = call(0, 1, { name: 'Agent', bg: true, agent_id: 'b456' });
  const back = compute(data([l2, call(60, 70), call(130, 131, { name: 'Read', path: '/tmp/tasks/b456.output' }), call(161, 170)]));
  assert.strictEqual(back.agent.agent_wait_min, 1); // 70 to 130 s
  assert.strictEqual(back.agent.model_min, 1.5); // 1 to 60 s and 131 to 161 s

  // A foreground Agent call opens no wait, and a background one with no end in the window counts nothing.
  const fg = compute(data([call(0, 1, { name: 'Agent', agent_id: 'c1' }), call(60, 70)]));
  assert.strictEqual(fg.agent.agent_wait_min, 0);
  const open = compute(data([call(0, 1, { name: 'Agent', bg: true, agent_id: 'd1' }), call(60, 70)]));
  assert.strictEqual(open.agent.agent_wait_min, 0);
  assert.strictEqual(open.agent.model_min, 1);
});

test('a call that opens with a heredoc takes the shape of the slow command it chains', () => {
  assert.strictEqual(timeShape("python3 - <<'EOF'\nprint(1)\nEOF\nnpm run validate"), 'npm run validate');
  assert.strictEqual(timeShape("python3 - <<'EOF' && git push origin feat/x\nprint(1)\nEOF"), 'git push origin feat/x');
  assert.strictEqual(timeShape("python3 - <<'EOF'\nprint(1)\nEOF"), "pythonN - <<'EOF'"); // nothing slow chained: unchanged
  assert.strictEqual(timeShape('npm run lint'), 'npm run lint');
  const M = compute(data([call(0, 100, { cmd: "node - <<'EOF'\nx\nEOF\nnpm run validate", tags: [] })]));
  assert.strictEqual(M.agent.top_bash_shapes_by_min[0][0], 'npm run validate');
});

test('a call that waited on the person stays out of the shapes by time', () => {
  const M = compute(data([call(0, 2000, { cmd: 'npm run find-ticket', tags: [] }), call(2100, 2130, { cmd: 'npm run lint', tags: [] })]));
  assert.deepStrictEqual(M.agent.top_bash_shapes_by_min.map(([k]) => k), ['npm run lint']);
});

test('the trend file gains new columns at the end; an older file keeps its rows', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dev-loop-audit-')), 'trend.csv');
  const old = TREND_COLUMNS.slice(0, TREND_COLUMNS.indexOf('agent_wait_min') + 1);
  const u = TREND_COLUMNS.indexOf('until_misses');
  assert.deepStrictEqual(TREND_COLUMNS.slice(u, u + 3), ['until_misses', 'until_miss_min', 'ci_stuck_queued']);
  fs.writeFileSync(file, `${old.join(',')}\n2026-10-12,${old.slice(1).map(() => '1').join(',')}\n`);
  appendTrend(file, trendRow(compute(data([call(0, 10)]))));
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.strictEqual(lines[0], TREND_COLUMNS.join(','));
  assert.strictEqual(lines.length, 3);
  assert.strictEqual(lines[1].split(',').length, TREND_COLUMNS.length);
  assert.strictEqual(lines[2].split(',').length, TREND_COLUMNS.length);
});

test('setup ends at a start helper\'s "ready in N s", not at the end of its chained call', () => {
  const M = compute(data([
    call(0, 102, { tags: ['helper', 'helper_start', 'qa'], res_head: 'booting\nready in 25s\n' }), // then chained a screenshot
    call(110, 112, { tags: ['input', 'qa'] }),
  ]));
  assert.strictEqual(M.qa.setup_median_warm_s, 25);
  assert.strictEqual(M.qa.setup_n_cold, 0);
  const plain = { t0: 0, t1: 50000, tool_s: 50, tags: ['helper_start'] };
  assert.strictEqual(readyClipped(plain, 'no ready line'), plain);
  assert.strictEqual(readyClipped(plain, 'Ready in 80 s'), plain); // longer than the call: kept
  assert.strictEqual(readyClipped({ ...plain, tags: ['helper'] }, 'ready in 5s').t1, 50000); // not a start helper
});

test('until misses and stuck CI runs reach the metrics and the trend row', () => {
  const M = compute(data([
    call(0, 90, { tags: ['loop', 'until_miss'] }),
    call(100, 130, { tags: ['loop', 'until_miss'] }),
    call(200, 210, { tags: ['loop'] }),
  ]), { summary: { runs: 3, stuck_queued: 2 } });
  assert.strictEqual(M.agent.until_misses, 2);
  assert.strictEqual(M.agent.until_miss_min, 2);
  const row = trendRow(M).split(',');
  const u = TREND_COLUMNS.indexOf('until_misses');
  assert.deepStrictEqual(row.slice(u, u + 3), ['2', '2', '2']);
});

test('fixes given to metrics.js split the CI runs in ci.json', () => {
  const ci = {
    window: { start_utc: '2026-10-19T00:00:00.000Z', end_utc: '2026-10-26T00:00:00.000Z' },
    summary: { ci_workflows: ['CI'], fix_splits: [] },
    runs: [
      { name: 'CI', conclusion: 'success', created_at: '2026-10-20T10:00:00Z', wall_s: 240 },
      { name: 'CI', conclusion: 'success', created_at: '2026-10-20T11:00:00Z', wall_s: 260 },
      { name: 'CI', conclusion: 'failure', created_at: '2026-10-21T11:00:00Z', wall_s: 900 },
      { name: 'Deploy', conclusion: 'success', created_at: '2026-10-21T11:00:00Z', wall_s: 900 },
      { name: 'CI', conclusion: 'success', created_at: '2026-10-22T10:00:00Z', wall_s: 215 },
    ],
  };
  const M = compute(data([]), ci, [{ name: 'since-fix', at: '2026-10-21T00:00:00Z' }]);
  assert.deepStrictEqual(M.ci.fix_splits[0].before, { n: 2, median_s: 250, p90_s: 260 });
  assert.deepStrictEqual(M.ci.fix_splits[0].after, { n: 1, median_s: 215, p90_s: 215 });
  assert.deepStrictEqual(compute(data([]), ci).ci.fix_splits, []);
});

// ---- verification ----
const bash = (startS, endS, cmd, extra = {}) => call(startS, endS, { cmd, tags: ['test'], ...extra });
const withT = (rs) => rs.map((r) => ({ ...r, t0: Date.parse(r.ts_use), t1: r.ts_res ? Date.parse(r.ts_res) : null }));
const FAIL = { is_error: true, res_head: 'Exit code 1' };

test('rerunGreen: the same check failed then passed with no edit between', () => {
  const rs = withT([
    bash(0, 5, 'npm test 2>&1 | tail -20', FAIL),
    bash(30, 40, 'npm test'), // same check once the pipe is dropped, no edit between
  ]);
  assert.strictEqual(require('./metrics.js').rerunGreen(rs).length, 1);
});

test('rerunGreen: an inline script that writes a file is an edit, not a check', () => {
  const { rerunGreen } = require('./metrics.js');
  const py = "python3 - <<'EOF'\np='src/a.test.ts'; s=open(p).read(); open(p,'w').write(s)\nEOF\nnpm test -- src/a.test.ts";
  const twice = withT([bash(0, 5, py, FAIL), bash(30, 40, py)]);
  assert.strictEqual(rerunGreen(twice).length, 0, 'a write script run twice is not a re-run');
  const between = withT([bash(0, 5, 'npm test', FAIL), bash(10, 11, "node -e 'require(\"fs\").writeFileSync(\"x\", \"y\")'", { tags: [] }), bash(30, 40, 'npm test')]);
  assert.strictEqual(rerunGreen(between).length, 0, 'a write script between is an edit');
});

test('rerunGreen: an edit, a sed -i or git checkout between makes it a fix, not a flake', () => {
  const { rerunGreen } = require('./metrics.js');
  const edited = withT([bash(0, 5, 'npm test', FAIL), call(10, 11, { name: 'Edit', tags: [] }), bash(30, 40, 'npm test')]);
  assert.strictEqual(rerunGreen(edited).length, 0);
  const sed = withT([bash(0, 5, 'npm test', FAIL), call(10, 11, { cmd: "sed -i '' s/a/b/ src/x.ts" }), bash(30, 40, 'npm test')]);
  assert.strictEqual(rerunGreen(sed).length, 0);
  const other = withT([bash(0, 5, 'npm test', FAIL), bash(30, 40, 'npm run lint', { tags: ['lint'] })]);
  assert.strictEqual(rerunGreen(other).length, 0);
  const late = withT([bash(0, 5, 'npm test', FAIL), bash(4000, 4010, 'npm test')]);
  assert.strictEqual(rerunGreen(late).length, 0, 'over 30 minutes apart');
  const passTwice = withT([bash(0, 5, 'npm test'), bash(30, 40, 'npm test')]);
  assert.strictEqual(rerunGreen(passTwice).length, 0);
});

test('fixLoops: 4 failures of one check in a row, reset by a question or a human message', () => {
  const { fixLoops } = require('./metrics.js');
  const f = (i) => bash(i * 20, i * 20 + 5, 'npm run lint', { ...FAIL, tags: ['lint'] });
  assert.strictEqual(fixLoops(withT([f(0), f(1), f(2)])).length, 0, 'three is allowed');
  const four = fixLoops(withT([f(0), f(1), f(2), f(3)]));
  assert.strictEqual(four.length, 1);
  assert.strictEqual(four[0].fails, 4);
  const asked = withT([f(0), f(1), f(2), call(70, 71, { name: 'AskUserQuestion', tags: [] }), f(4), f(5)]);
  assert.strictEqual(fixLoops(asked).length, 0);
  const human = withT([f(0), f(1), f(2), f(4), f(5)]);
  assert.strictEqual(fixLoops(human, [Date.parse(t(65))]).length, 0);
  const passed = withT([f(0), f(1), f(2), bash(65, 70, 'npm run lint', { tags: ['lint'] }), f(4)]);
  assert.strictEqual(fixLoops(passed).length, 0, 'a pass ends the streak');
  const five = fixLoops(withT([f(0), f(1), f(2), f(3), f(4), bash(110, 115, 'npm run lint', { tags: ['lint'] })]));
  assert.strictEqual(five.length, 1, 'counted once, when the streak ends');
  assert.strictEqual(five[0].fails, 5);
});

test('compute reports the verification numbers and the trend row carries them', () => {
  const calls = [
    bash(0, 5, 'npm run verify', { ...FAIL, tags: ['verify'] }),
    bash(30, 70, 'npm run verify', { tags: ['verify'] }),
    bash(100, 140, 'npm run verify', { tags: ['verify'] }),
  ];
  const checks = { verification: { stamps: { agent_commits: 4, verified_share: 0.5 }, test_waits: { added: 3 } } };
  const M = compute(data(calls), null, null, checks);
  assert.strictEqual(M.agent.rerun_green, 1);
  assert.strictEqual(M.agent.verify_calls, 3);
  assert.strictEqual(M.agent.verify_median_s, 40);
  const row = trendRow(M).split(',');
  assert.strictEqual(row[TREND_COLUMNS.indexOf('agent_commits')], '4');
  assert.strictEqual(row[TREND_COLUMNS.indexOf('verified_share')], '0.5');
  assert.strictEqual(row[TREND_COLUMNS.indexOf('test_waits_added')], '3');
  assert.strictEqual(row.length, TREND_COLUMNS.length);
  // no checks.json: those cells stay empty
  assert.strictEqual(trendRow(compute(data(calls))).split(',')[TREND_COLUMNS.indexOf('agent_commits')], '');
});

const gateRun = (a, b, extra = {}) => call(a, b, { cmd: 'npm run validate', tags: ['gate'], ...extra });
const pushRun = (a, b, extra = {}) => call(a, b, { cmd: 'git push', tags: ['git_push'], ...extra });

test('a full gate run by hand, then a push in the same session within 30 minutes, is counted', () => {
  const M = compute(data([gateRun(0, 120), pushRun(420, 480)]));
  assert.strictEqual(M.gate.gate_then_push, 1);
  assert.strictEqual(M.gate.gate_then_push_min, 2);
  assert.deepStrictEqual(M.gate.gate_then_push_sessions, [{ session: 'sess-000', n: 1, min: 2 }]);
  assert.strictEqual(M.gate.gate_then_push_note, 'hook unknown: counted anyway');
  const row = trendRow(M).split(',');
  assert.strictEqual(row[TREND_COLUMNS.indexOf('gate_then_push')], '1');
  assert.strictEqual(row[TREND_COLUMNS.indexOf('gate_then_push_min')], '2');
});

test('a gate run with no push after it, a background gate run, and a push 2 h later are not counted', () => {
  const none = compute(data([gateRun(0, 60), pushRun(-600, -560)])); // the push came before
  assert.strictEqual(none.gate.gate_then_push, 0);
  const bg = compute(data([gateRun(0, 60, { bg: true }), pushRun(300, 360)]));
  assert.strictEqual(bg.gate.gate_then_push, 0);
  const late = compute(data([gateRun(0, 60), pushRun(7260, 7320)]));
  assert.strictEqual(late.gate.gate_then_push, 0);
  const other = compute(data([gateRun(0, 60), pushRun(300, 360, { session: 'sess-0002' })]));
  assert.strictEqual(other.gate.gate_then_push, 0, 'another session');
  const failed = compute(data([gateRun(0, 60, { is_error: true }), pushRun(300, 360)]));
  assert.strictEqual(failed.gate.gate_then_push, 0, 'a failed gate run is fixed, not repeated, by the push');
});

test('gate then push follows what checks.json says about the pre-push hook', () => {
  const calls = [gateRun(0, 60), pushRun(300, 360)];
  const has = (hooks, managers = []) => ({ hooks: { hooks, managers } });
  const yes = compute(data(calls), null, null, has([{ name: 'pre-push' }]));
  assert.strictEqual(yes.gate.gate_then_push, 1);
  assert.strictEqual(yes.gate.gate_then_push_note, null);
  const no = compute(data(calls), null, null, has([{ name: 'pre-commit' }]));
  assert.strictEqual(no.gate.gate_then_push, 0, 'no pre-push hook: the push does not repeat the gate');
  const husky = compute(data(calls), null, null, has([], [{ name: 'husky', hooks: ['pre-push'] }]));
  assert.strictEqual(husky.gate.gate_then_push, 1);
  const lefthook = compute(data(calls), null, null, has([], [{ name: 'lefthook' }]));
  assert.strictEqual(lefthook.gate.gate_then_push, 1);
  assert.strictEqual(lefthook.gate.gate_then_push_note, 'hook unknown: counted anyway');
});

test('a push the hook refused does not count as the one that repeats the gate', () => {
  const M = compute(data([gateRun(0, 60), pushRun(300, 301, { tags: ['git_push', 'hook_refused'] })]));
  assert.strictEqual(M.gate.gate_then_push, 0);
});

test('a machine stall: no call starts or ends for 10 min while a quick tool is open, so its calls leave the totals', () => {
  const s = (id) => ({ session: `sess-${id}` });
  const M = compute(data([
    call(0, 1400, { ...s('aaaa'), name: 'Read' }), // a Read open for 23 min: the machine stopped
    call(5, 1395, { ...s('bbbb') }), // a command in another session, open across the same gap
    call(1410, 1420, { ...s('aaaa') }),
  ]));
  assert.strictEqual(M.agent.machine_stalls, 1);
  assert.strictEqual(M.agent.machine_stall_calls, 2);
  assert.strictEqual(M.agent.machine_stall_examples[0].sessions, 2);
  assert.strictEqual(M.agent.calls_over_60s, 0);
  assert.strictEqual(M.agent.person_waits, 0);
  assert.ok(M.agent.wall_min < 1);
});

test('a long command alone is not a stall, even with nothing else running', () => {
  const M = compute(data([call(0, 600), call(610, 612, { name: 'Read' })]));
  assert.strictEqual(M.agent.machine_stalls, 0);
  assert.strictEqual(M.agent.calls_over_60s, 1);
  assert.strictEqual(M.agent.calls_over_60s_min, 10);
});

test('appendTrend keeps rows in date order when a skipped week is read late', () => {
  const { appendTrend, TREND_COLUMNS } = require('./metrics.js');
  const os = require('node:os');
  const path = require('node:path');
  const fsm = require('node:fs');
  const file = path.join(fsm.mkdtempSync(path.join(os.tmpdir(), 'trend-')), 'trend.csv');
  const row = (w) => [w, ...TREND_COLUMNS.slice(1).map(() => '1')].join(',');
  appendTrend(file, row('2026-11-30'));
  appendTrend(file, row('2026-12-14'));
  appendTrend(file, row('2026-12-07'));
  const weeks = fsm.readFileSync(file, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')[0]);
  assert.deepStrictEqual(weeks, ['2026-11-30', '2026-12-07', '2026-12-14']);
});

const handBack = (sec, tool) => ({ session: 'sess-0001', ts: t(sec), ...(tool ? { tool } : {}) });
const waitsFor = (calls, events) => compute({ ...data(calls), agent_events: events }).agent;

test('a job hand-back is job wait, an agent hand-back is agent wait, neither is model time', () => {
  const calls = [call(0, 10), call(130, 140), call(260, 270)];
  const a = waitsFor(calls, [handBack(70, 'Bash'), handBack(200, 'Agent')]);
  assert.strictEqual(a.job_wait_min, 1); // 10 s to 70 s
  assert.strictEqual(a.agent_wait_min, 1); // 140 s to 200 s
  assert.strictEqual(a.model_min, 2); // 60 s after each
});

test('where a job and an agent are both waited on, the minutes are the agent\'s', () => {
  const calls = [call(0, 10), call(200, 210)];
  const a = waitsFor(calls, [handBack(70, 'Agent'), handBack(130, 'Monitor')]);
  assert.strictEqual(a.agent_wait_min, 1);
  assert.strictEqual(a.job_wait_min, 1);
  assert.strictEqual(a.model_min, 1.2);
  const both = waitsFor(calls, [handBack(130, 'Agent'), handBack(70, 'Bash')]);
  assert.strictEqual(both.agent_wait_min, 2);
  assert.strictEqual(both.job_wait_min, 0);
});

test('a background job opens no wait while the agent makes other calls', () => {
  const calls = [call(0, 1, { id: 'job', bg: true }), call(61, 62), call(122, 123), call(300, 301)];
  const a = waitsFor(calls, [{ session: 'sess-0001', ts: t(183), use_id: 'job', tool: 'Bash' }]);
  assert.strictEqual(a.job_wait_min, 1); // only 123 s to 183 s, the gap where it lands
  assert.strictEqual(a.model_min, 4); // 60 + 60 + 117 s
});

test('job_wait_min is the last trend column, and an old trend file gets an empty cell', () => {
  assert.strictEqual(TREND_COLUMNS[TREND_COLUMNS.length - 1], 'job_wait_min');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dev-loop-audit-')), 'trend.csv');
  const old = TREND_COLUMNS.slice(0, -1);
  fs.writeFileSync(file, `${old.join(',')}\n2026-10-12${','.repeat(old.length - 1)}\n`);
  appendTrend(file, trendRow(compute(data([call(0, 1)]))));
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.strictEqual(lines[1].split(',').length, TREND_COLUMNS.length);
  assert.strictEqual(lines[2].split(',').pop(), '0');
});
