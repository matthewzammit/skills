const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findFailures, scan } = require('./find-good-tests');

test('reads the failing test from each runner, through colour codes', () => {
  const output = [
    '\u001b[31mFAIL\u001b[39m src/a.test.ts (5.1 s)', ' FAIL  web src/b.spec.tsx > suite > case',
    'FAILED tests/test_c.py::test_total - assert 1 == 2', '--- FAIL: TestSum/empty (0.00s)', 'rspec ./spec/d_spec.rb:12 # sums',
    'FAIL to connect', '  12: FAIL src/quoted.test.ts',
  ].join('\n');
  assert.deepEqual(findFailures(output).map((f) => f.file ?? f.name), [
    'src/a.test.ts', 'src/b.spec.tsx', 'tests/test_c.py', 'TestSum', './spec/d_spec.rb',
  ]);
});

test('counts a failure once, only for this repo, only from tool output', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'good-')));
  const root = path.join(dir, 'repo');
  const projects = path.join(dir, 'projects', 'p', 'sub');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(projects, { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'a.test.ts'), '');
  const now = new Date().toISOString();
  const record = (id, cwd, content, timestamp = now) => JSON.stringify({
    cwd, timestamp, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
  });
  const first = [
    record('1', root, 'FAIL src/a.test.ts\nFAIL src/a.test.ts\nsecret words'),
    record('2', `${root}-other`, 'FAIL src/a.test.ts'),
    record('3', root, [{ type: 'text', text: 'FAIL src/gone.test.ts' }]),
    record('4', root, 'FAIL src/a.test.ts', '2001-01-01T00:00:00Z'),
    JSON.stringify({ cwd: root, timestamp: now, message: { content: 'FAIL src/a.test.ts' } }),
  ];
  fs.writeFileSync(path.join(projects, 'one.jsonl'), first.join('\n'));
  // A forked session copies the history of the first one.
  fs.writeFileSync(path.join(projects, 'two.jsonl'), [first[0], record('5', path.join(root, 'src'), 'FAIL a.test.ts')].join('\n'));
  const result = await scan({ roots: [root], projects: path.join(dir, 'projects'), since: Date.now() - 864e5 });
  assert.equal(result.tests.length, 1);
  assert.equal(result.tests[0].test, path.join('src', 'a.test.ts'));
  assert.equal(result.tests[0].failures, 2);
  assert.ok(!JSON.stringify(result).includes('secret words'));
  fs.rmSync(dir, { recursive: true });
});

test('no session history is said so, not reported as no failures', async () => {
  const result = await scan({ roots: ['/no/such/repo'], projects: '/no/such/dir', since: 0 });
  assert.equal(result.found, false);
});
