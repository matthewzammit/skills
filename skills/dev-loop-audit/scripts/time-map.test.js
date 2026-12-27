// Run with: node --test skills/dev-loop-audit/scripts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { dropHeredocs, programs, waitKind, ownSeconds, assignKinds, isReadOnly, loneReads, timeMap, text } = require('./time-map.js');

const at = (sec) => new Date(Date.UTC(2026, 9, 20, 10, 0, 0) + sec * 1000).toISOString();
let n = 0;
const call = (startS, endS, extra = {}) => ({
  id: `c${n++}`, session: 's1', msg: extra.msg || `m${n}`, name: 'Bash', cmd: 'ls', ts_use: at(startS), ts_res: at(endS), tool_s: endS - startS, tags: [], ...extra,
});
const marked = (calls) => calls.map((r) => ({ ...r, t0: Date.parse(r.ts_use), t1: Date.parse(r.ts_res), wait: false }));
const data = (calls) => ({ window: { from: '2026-10-19', to: '2026-10-29', start_utc: '2026-10-19T00:00:00.000Z', end_utc: '2026-10-29T00:00:00.000Z' }, calls, humans: [], sessions: {}, counts: {}, addons: [] });

test('a command is named by the programs it runs, whatever the repo', () => {
  assert.deepStrictEqual(programs('npm run -s test:unit -- --watch=false 2>&1 | tail -20'), ['npm run test:unit']);
  assert.deepStrictEqual(programs('pnpm --silent run build'), ['pnpm run build']);
  assert.deepStrictEqual(programs('cd /a/b && FOO=1 git -C /x push -u origin main > /tmp/p.log 2>&1; echo "exit $?"; tail -3 /tmp/p.log'), ['git push']);
  assert.deepStrictEqual(programs('gh pr view 12 --json state'), ['gh pr']);
  assert.deepStrictEqual(programs('node scripts/build.js'), ['node build.js']);
  assert.deepStrictEqual(programs('python3 tools/x.py'), ['python x.py']);
  assert.deepStrictEqual(programs('bash ./tools/up.sh now'), ['./up.sh']);
  assert.deepStrictEqual(programs('timeout 60 npx eslint src'), ['npx eslint']);
  assert.deepStrictEqual(programs('"/Applications/My App.app/Contents/MacOS/My App" --headless'), ['My-App']);
  assert.deepStrictEqual(programs('for f in *.ts; do if true; then wc -l "$f"; fi; done'), ['wc']);
  assert.deepStrictEqual(programs('export A=1; echo "a; npm run nothing"'), []);
  assert.deepStrictEqual(programs('mkdir -p out && npm run build && cp a out/'), ['npm run build']);
});

test('heredoc bodies are not commands, also when the body was cut off', () => {
  assert.deepStrictEqual(programs("python3 - <<'EOF'\nimport os\nfor x in y: pass\nEOF\ngit status"), ['python (inline script)', 'git status']);
  assert.deepStrictEqual(programs("cd /r && python3 - <<'PY'\np='src/app'\ns = open(p).read()\nif s: pa"), ['python (inline script)']);
  assert.strictEqual(dropHeredocs('cat <<< "x"\nls'), 'cat <<< "x"\nls');
});

test('foreground waits: following a log, a loop that sleeps, watching CI, a long sleep', () => {
  assert.strictEqual(waitKind('tail -n +1 -f build.log | grep -m1 done'), 'wait: tail -f');
  assert.strictEqual(waitKind('L=x; perl -e \'alarm 590; exec @ARGV\' sh -c "tail -n +1 -f $L | grep -m1 \'ready\'"'), 'wait: tail -f');
  assert.strictEqual(waitKind('until curl -s localhost:3000; do sleep 1; done'), 'wait: loop with sleep');
  assert.strictEqual(waitKind('for i in $(seq 1 30); do test -f x && break; sleep 2; done'), 'wait: loop with sleep');
  assert.strictEqual(waitKind('gh run watch 123'), 'wait: gh run watch');
  assert.strictEqual(waitKind('sleep 45; grep PASSED v.log'), 'wait: sleep');
  assert.strictEqual(waitKind('for f in a b; do tap $f; sleep 1; done'), null);
  assert.strictEqual(waitKind('tail -5 build.log'), null);
});

test('own seconds never count a second of one message twice', () => {
  const calls = marked([call(0, 10, { msg: 'A' }), call(0, 30, { msg: 'A' }), call(5, 8, { msg: 'A' }), call(100, 107)]);
  ownSeconds(calls);
  // In finishing order: the 8 s call gets 3, the 10 s one the 2 s after it, the 30 s one the rest. 30 s in all.
  assert.deepStrictEqual(calls.map((r) => r.own_s), [2, 20, 3, 7]);
});

test('a chained command goes to the program that is slowest on its own', () => {
  const calls = marked([
    call(0, 40, { cmd: 'git push' }), call(50, 52, { cmd: 'git commit -m x' }), call(60, 100, { cmd: 'git commit -m y && git push' }),
    call(200, 201, { name: 'mcp__Some_Server__do_it' }), call(210, 211, { cmd: 'npm run dev', bg: true }),
    call(220, 300, { cmd: 'npm run validate', bg: true, res_head: 'Command did not complete within its 95s timeout and was moved to the background' }),
  ]);
  assignKinds(calls);
  assert.deepStrictEqual(calls.map((r) => r.kind), ['git push', 'git commit', 'git push', 'Some_Server: do_it', 'Bash (background launch)', 'npm run validate']);
  assert.deepStrictEqual(calls.map((r) => r.chained), [false, false, true, false, false, false]);
});

test('lone reads are runs of single read-only calls, one per message', () => {
  const calls = marked([
    call(0, 1, { name: 'Read' }), call(3, 4, { cmd: 'git log -3' }), call(6, 7, { name: 'Grep' }), // one run, 2 extra turns
    call(9, 10, { cmd: 'rm x' }), call(12, 13, { name: 'Read' }), // alone
    call(20, 21, { name: 'Read', msg: 'two' }), call(20, 21, { name: 'Read', msg: 'two' }), // already in one message
  ]);
  assert.deepStrictEqual(loneReads(calls), { runs: 1, extra_turns: 2, median_gap_s: 2, min: 0.1 });
  assert.strictEqual(loneReads(calls, [{ session: 's1', ts: at(2) }]).extra_turns, 1);
  assert.ok(!isReadOnly({ name: 'Bash', cmd: 'cat a > b' }));
  assert.ok(!isReadOnly({ name: 'Bash', cmd: 'sed -i s/a/b/ f' }));
  assert.ok(isReadOnly({ name: 'Bash', cmd: 'grep -n x f 2>/dev/null | head' }));
});

test('the map: every counted minute lands in a kind, by week, with the headline and the cost', () => {
  const T = timeMap(data([
    call(0, 60, { cmd: 'npm test' }),
    call(70, 370, { name: 'AskUserQuestion', cmd: undefined }),
    call(86400 * 8, 86400 * 8 + 120, { cmd: 'npm test' }),
  ]));
  const k = T.kinds.find((x) => x.kind === 'npm test');
  assert.strictEqual(k.min, 3);
  assert.deepStrictEqual(k.week_min, [1, 2]);
  assert.strictEqual(T.headline.person_h, 0.1);
  assert.strictEqual(T.cost.one_helper_tokens_m, 7.6);
  assert.strictEqual(T.cost.four_helpers_tokens_m, 15.4);
  assert.strictEqual(T.first_day_found, '2026-10-20');
  assert.ok(text(T).includes('(3 d)'));
  assert.ok(text(T).includes('not hours of your day'));
});
