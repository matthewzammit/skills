// Run with: node --test skills/dev-loop-audit/scripts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { repoNameFromUrl, parseArgs, windowFrom, median, p90, parseYaml, globToRegex, redact } = require('./common.js');

test('parseArgs reads flags, values and repeats', () => {
  const a = parseArgs(['--from', '2026-10-19', '--no-jobs', '--match', 'a', '--match', 'b', 'x']);
  assert.strictEqual(a.from, '2026-10-19');
  assert.strictEqual(a['no-jobs'], true);
  assert.deepStrictEqual(a.match, ['a', 'b']);
  assert.deepStrictEqual(a._, ['x']);
});

test('parseArgs refuses options joined into one argument', () => {
  assert.throws(() => parseArgs(['--from 2026-10-19 --config c.json']), /one option per argument/);
});

test('the default window is last week, Monday to Monday', () => {
  const w = windowFrom({}, new Date(2026, 9, 28, 15, 0)); // a Wednesday
  assert.strictEqual(w.from, '2026-10-19');
  assert.strictEqual(w.to, '2026-10-26');
  const mon = windowFrom({}, new Date(2026, 9, 26, 8, 30)); // a Monday morning
  assert.strictEqual(mon.from, '2026-10-19');
  assert.strictEqual(mon.to, '2026-10-26');
});

test('--days and --from/--to windows', () => {
  const d = windowFrom({ days: '7' }, new Date(2026, 9, 28, 15, 0));
  assert.strictEqual(d.from, '2026-10-21');
  assert.strictEqual(d.to, '2026-10-28');
  const f = windowFrom({ from: '2026-10-01', to: '2026-11-01' });
  assert.strictEqual(f.from, '2026-10-01');
  assert.throws(() => windowFrom({ from: '2026-10-01' }), /both/);
  assert.throws(() => windowFrom({ from: '2026-10-02', to: '2026-10-01' }), /ends before/);
});

test('weeksToAudit: every week since the newest trend row, so a skipped week is read next time', () => {
  const { weeksToAudit } = require('./common.js');
  const thu = new Date(2026, 11, 24, 10, 0); // Thursday 2026-12-24
  // The week of 12-07 was skipped: the run reads 12-07 and 12-14.
  assert.deepStrictEqual(weeksToAudit(['2026-11-23', '2026-11-30'], thu).weeks, [
    { from: '2026-12-07', to: '2026-12-14' },
    { from: '2026-12-14', to: '2026-12-21' },
  ]);
  // A gap behind a later week is found too, and rows may be out of order.
  assert.deepStrictEqual(weeksToAudit(['2026-12-14', '2026-11-30'], thu).weeks, [{ from: '2026-12-07', to: '2026-12-14' }]);
  // Up to date: nothing.
  assert.deepStrictEqual(weeksToAudit(['2026-11-30', '2026-12-07', '2026-12-14'], thu).weeks, []);
  // No rows: last week only.
  assert.deepStrictEqual(weeksToAudit([], thu).weeks, [{ from: '2026-12-14', to: '2026-12-21' }]);
  // A Monday-morning run counts the week that just ended.
  assert.deepStrictEqual(weeksToAudit(['2026-12-07'], new Date(2026, 11, 21, 8, 30)).weeks, [{ from: '2026-12-14', to: '2026-12-21' }]);
  // Too many: the newest four, the count left out, and nothing past the look-back (8 weeks).
  const long = weeksToAudit(['2026-10-05'], thu);
  assert.strictEqual(long.weeks.length, 4);
  assert.strictEqual(long.weeks[3].from, '2026-12-14');
  assert.strictEqual(long.skipped, 4);
});

test('median and p90 (nearest rank)', () => {
  assert.strictEqual(median([3, 1, 2]), 2);
  assert.strictEqual(median([1, 2, 3, 4]), 2.5);
  assert.strictEqual(median([]), null);
  assert.strictEqual(p90([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 10);
  assert.strictEqual(p90([5]), 5);
});

test('parseYaml reads a workflow file', () => {
  const doc = parseYaml(`
name: CI # the main check
on:
  push:
    branches: [main]
    paths-ignore:
      - '**.md'
      - "docs/**"
  workflow_dispatch:
jobs:
  test:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - name: Lint
        run: npm run lint || true
      - run: |
          npm ci
          npm test
`);
  assert.strictEqual(doc.name, 'CI');
  assert.deepStrictEqual(doc.on.push.branches, ['main']);
  assert.deepStrictEqual(doc.on.push['paths-ignore'], ['**.md', 'docs/**']);
  assert.ok('workflow_dispatch' in doc.on);
  assert.strictEqual(doc.jobs.test['timeout-minutes'], 15);
  assert.strictEqual(doc.jobs.test.steps.length, 3);
  assert.strictEqual(doc.jobs.test.steps[1].run, 'npm run lint || true');
  assert.strictEqual(doc.jobs.test.steps[2].run, 'npm ci\nnpm test');
});

test('parseYaml: a list at the same indent as its key, and inline maps', () => {
  const doc = parseYaml('a:\n- x\n- y\nb: {k: v, n: 2}\n');
  assert.deepStrictEqual(doc.a, ['x', 'y']);
  assert.deepStrictEqual(doc.b, { k: 'v', n: 2 });
});

test('globToRegex follows GitHub path filters', () => {
  assert.ok(globToRegex('**.md').test('docs/a/b.md'));
  assert.ok(globToRegex('docs/**').test('docs/a/b.txt'));
  assert.ok(!globToRegex('docs/*').test('docs/a/b.txt'));
  assert.ok(globToRegex('src/**/*.ts').test('src/a.ts'));
});

test('redact masks tokens and keeps the rest', () => {
  const s = redact('curl -H "Authorization: Bearer abcdefghijklmnop123" ghp_abcdefghijklmnopqrstuvwxyz123 ok');
  assert.ok(!s.includes('abcdefghijklmnop123'));
  assert.ok(!s.includes('ghp_abcdefghijklmnopqrstuvwxyz123'));
  assert.ok(s.endsWith('ok'));
});

test('repoNameFromUrl reads ssh and https remotes', () => {
  assert.strictEqual(repoNameFromUrl('git@github.com:owner/my-app.git\n'), 'my-app');
  assert.strictEqual(repoNameFromUrl('https://github.com/owner/my-app'), 'my-app');
  assert.strictEqual(repoNameFromUrl(''), null);
});

test('run kills a call that outlasts the timeout and names the command', () => {
  const { run } = require('./common.js');
  assert.throws(() => run('node', ['-e', 'setTimeout(()=>{},5000)'], { timeout: 200 }), /timed out after 0.2 s: node -e.*DEV_LOOP_AUDIT_TIMEOUT_MS=400\./);
  assert.strictEqual(run('node', ['-e', 'process.stdout.write("ok")']), 'ok');
});

test('DEV_LOOP_AUDIT_TIMEOUT_MS overrides the 300 s default', () => {
  const { timeoutMs } = require('./common.js');
  assert.strictEqual(timeoutMs({}), 300000);
  assert.strictEqual(timeoutMs({ DEV_LOOP_AUDIT_TIMEOUT_MS: '5000' }), 5000);
  assert.strictEqual(timeoutMs({ DEV_LOOP_AUDIT_TIMEOUT_MS: 'soon' }), 300000);
});

test('printElapsed writes one elapsed line', () => {
  const { printElapsed } = require('./common.js');
  let out = '';
  printElapsed({ write: (x) => { out += x; } });
  assert.match(out, /^elapsed \d+ s\n$/);
});

test('fixesFrom: --since-fix wins over the config; fixSplits keeps fixes inside the window', () => {
  const { fixesFrom, fixSplits } = require('./common.js');
  assert.deepStrictEqual(fixesFrom({ 'since-fix': '2026-10-21T00:00:00Z' }, { pastFixes: [{ name: 'x', at: '2026-10-01T00:00:00Z' }] }),
    [{ name: 'since-fix', at: '2026-10-21T00:00:00.000Z' }]);
  assert.deepStrictEqual(fixesFrom({}, { pastFixes: [{ name: 'cache', at: '2026-10-21T00:00:00Z' }, { name: 'no time' }] }),
    [{ name: 'cache', at: '2026-10-21T00:00:00.000Z' }]);
  assert.deepStrictEqual(fixesFrom({}, {}), []);
  const win = { start_utc: '2026-10-19T00:00:00.000Z', end_utc: '2026-10-26T00:00:00.000Z' };
  const runs = [{ created_at: '2026-10-20T00:00:00Z', wall_s: 240 }, { created_at: '2026-10-21T00:00:00Z', wall_s: 215 }];
  const [s] = fixSplits(runs, [{ name: 'f', at: '2026-10-21T00:00:00.000Z' }, { name: 'late', at: '2026-11-01T00:00:00.000Z' }], win);
  assert.strictEqual(s.before.median_s, 240);
  assert.strictEqual(s.after.median_s, 215); // a run at the fix time counts as after
  assert.strictEqual(fixSplits(runs, [{ name: 'late', at: '2026-11-01T00:00:00.000Z' }], win).length, 0);
});
