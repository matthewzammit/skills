const test = require('node:test');
const assert = require('node:assert');
const { readRun, compare, ok } = require('./compare-runs');

const run = (root, files) => readRun(JSON.stringify({
  testResults: Object.entries(files).map(([name, tests]) => ({
    name: `${root}/${name}`, status: 'passed',
    assertionResults: tests.map((t) => (typeof t === 'string' ? { fullName: t, status: 'passed' } : t)),
  })),
}));

test('exactly the picked tests gone passes, across two checkouts and a removed file', () => {
  const before = run('/a/repo', { 'src/x.test.js': ['fee is free', 'fee runs'], 'lib/y.test.js': ['many 2', 'many 3'] });
  const after = run('/b/scratch/copy', { 'src/x.test.js': ['fee is free'] });
  const r = compare(before, after, [{ file: 'src/x.test.js', name: 'runs' }, { file: 'lib/y.test.js', name: 'many %i' }]);
  assert.equal(r.gone.length, 3);
  assert.ok(ok(r), JSON.stringify(r));
});

test('a test that went missing without being picked fails the check', () => {
  const before = run('/r', { 'a.test.js': ['one', 'two'], 'b.test.js': ['two'] });
  const after = run('/r', { 'a.test.js': ['one'], 'b.test.js': [] });
  const r = compare(before, after, [{ file: 'a.test.js', name: 'two' }]);
  assert.deepEqual(r.goneNotPicked.map((t) => t.file), ['/r/b.test.js']);
  assert.ok(!ok(r));
});

test('one of two tests with the same name is still counted as gone', () => {
  const r = compare(run('/r', { 'a.test.js': ['same', 'same'] }), run('/r', { 'a.test.js': ['same'] }), []);
  assert.equal(r.goneNotPicked.length, 1);
});

test('a picked test left in place fails the check', () => {
  const same = run('/r', { 'a.test.js': ['one'] });
  const r = compare(same, same, ['one']);
  assert.equal(r.stillThere.length, 1);
  assert.ok(!ok(r));
});

test('a red test or a file that no longer loads fails the check', () => {
  const before = run('/r', { 'a.test.js': ['one', 'two'], 'b.test.js': ['three'] });
  const after = readRun(JSON.stringify({
    testResults: [
      { name: '/r/a.test.js', assertionResults: [{ fullName: 'one', status: 'failed' }] },
      { name: '/r/b.test.js', status: 'failed', assertionResults: [] },
    ],
  }));
  const r = compare(before, after, ['two']);
  assert.equal(r.failing.length, 2);
  assert.ok(!ok(r));
});
