const test = require('node:test');
const assert = require('node:assert');
const { countTests, makeBatches, sampleIndexes, estimate } = require('./estimate');

test('counts each way of writing a test, and not a call that only ends in "test"', () => {
  const source = `
    it('a', () => {}); it.skip('b', () => {}); test.only('c', () => {});
    it.each([1, 2])('d %i', () => {});
    test.each\`x\n\${1}\`('e $x', () => {});
    /ab+/.test(value); submit('x'); unit.it('y');`;
  assert.equal(countTests('a.test.ts', source), 5);
  assert.equal(countTests('test_a.py', 'def test_a():\n    async def test_b(self):\ndef helper_test_():'), 2);
  assert.equal(countTests('ATest.php', '#[Test]\npublic function testOne() {}\n#[Test]\npublic function two() {}'), 2);
  assert.equal(countTests('src/a.ts', "it('not a test file')"), 0);
});

test('a batch stays small enough for one helper', () => {
  const files = Array.from({ length: 30 }, (_, i) => ({ path: `f${String(i).padStart(2, '0')}`, lines: 10, tests: 1 }));
  files.push({ path: 'g', lines: 5000, tests: 100 }, { path: 'h', lines: 600, tests: 1 }, { path: 'i', lines: 600, tests: 1 });
  const batches = makeBatches(files);
  assert.ok(batches.every((b) => b.files.length <= 14 && (b.files.length === 1 || b.lines <= 1100)));
  assert.equal(batches.flatMap((b) => b.files).length, 33);
});

test('the sample is small and spread across the repo, not the first folder', () => {
  assert.deepEqual(sampleIndexes(0), []);
  assert.deepEqual(sampleIndexes(3), [1]);
  assert.deepEqual(sampleIndexes(104), [10, 31, 52, 72, 93]);
});

test('the estimate matches the run it came from, and is never shown as free', () => {
  assert.deepEqual(estimate(8959), { millions: [94, 190], usd: [31, 62] });
  assert.deepEqual(estimate(3), { millions: [1, 1], usd: [1, 1] });
});
