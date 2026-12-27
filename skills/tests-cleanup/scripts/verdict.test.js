const test = require('node:test');
const assert = require('node:assert');
const { judge, toText } = require('./verdict');

// A trimmed copy of a real Stryker report on a toy file: ids, lines and who noticed what are as Stryker wrote them.
function toyReport() {
  const names = [
    ['fee is free for a vip', 3], ['fee is free for another vip', 4], ['fee is 2 at 100', 5], ['fee is 5 above 100', 6],
    ['fee is defined', 7], ['fee runs', 8], ['one item', 10], ['many items 2', 11], ['many items 3', 11], ['drains', 12],
  ];
  const tests = names.map(([name, line], i) => ({ id: String(i), name, location: { start: { line, column: 3 } } }));
  const mutant = (line, status, killedBy, coveredBy, replacement) => ({
    mutatorName: 'ConditionalExpression', replacement, status, killedBy, coveredBy,
    location: { start: { line, column: 1 }, end: { line, column: 4 } },
  });
  const mutants = [
    mutant(2, 'Killed', ['0', '1'], ['0', '1', '2', '3', '5'], 'false'),
    mutant(2, 'Killed', ['2', '3'], ['0', '1', '2', '3', '5'], 'true'),
    mutant(3, 'Killed', ['2'], ['2', '3', '5'], 'true'),
    mutant(3, 'Killed', ['3'], ['2', '3', '5'], 'false'),
    mutant(5, 'Killed', ['6'], ['6', '7', '8'], 'false'),
    mutant(5, 'Killed', ['7', '8'], ['6', '7', '8'], 'true'),
    mutant(6, 'Killed', ['9'], ['9'], 'n <= 0'),
    mutant(6, 'Timeout', undefined, ['9'], 'n + 1'),
    // Runs on load, so Stryker records no coverage for it.
    mutant(7, 'Killed', ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], [], '{}'),
  ];
  return {
    config: { disableBail: true, coverageAnalysis: 'perTest' },
    testFiles: { 'src/fee.test.js': { tests } },
    files: { 'src/fee.js': { source: 'a\nif (vip)\nb\nc\nd\ne\nf\n', mutants } },
  };
}

const mark = (line, title, reason = 'copy') => ({ file: 'src/fee.test.js', line, title, reason });
const titles = (list) => list.map((i) => i.title);

test('one of two copies stays when both are marked, or the break they share goes unnoticed', () => {
  const r = judge({ reports: [toyReport()], marks: [mark(3, 'is free for a vip'), mark(4, 'is free for another vip')] });
  assert.equal(r.putBack.length, 1);
  assert.equal(r.canGo.length, 1);
  assert.equal(r.putBack[0].break.line, 2);
});

test('a test that only notices what others notice can go, even when its only break runs on load', () => {
  const r = judge({ reports: [toyReport()], marks: [mark(7, 'is defined'), mark(8, 'runs')] });
  assert.deepEqual(titles(r.canGo), ['is defined', 'runs']);
  assert.equal(r.canGo[0].reached, 1);
  assert.equal(r.canGo[0].alsoNoticedBy.length, 3);
});

test('the only catcher of a break is put back, however sure the mark was', () => {
  const r = judge({ reports: [toyReport()], marks: [mark(12, 'drains')] });
  assert.deepEqual(titles(r.putBack), ['drains']);
  assert.equal(r.canGo.length, 0);
});

test('a timeout with no named catcher keeps a test that ran the broken line', () => {
  const report = toyReport();
  report.files['src/fee.js'].mutants = report.files['src/fee.js'].mutants.filter((m) => m.status === 'Timeout');
  const r = judge({ reports: [report], marks: [mark(12, 'drains')] });
  assert.equal(r.putBack.length, 1);
});

test('a timed-out break is named in the proof, since nobody knows which test caught it', () => {
  const report = toyReport();
  report.files['src/fee.js'].mutants.find((m) => m.status === 'Timeout').coveredBy = ['5', '9'];
  const r = judge({ reports: [report], marks: [mark(8, 'runs')] });
  assert.equal(r.canGo[0].timedOut, 1);
  assert.match(toText(r), /1 timed out, so who caught it is not known/);
});

test('one mark on an it.each line covers every test it makes', () => {
  const r = judge({ reports: [toyReport()], marks: [mark(11, 'many items %i')] });
  assert.equal(r.putBack[0].tests.length, 2);
});

test('a wrong line number does not judge the test that happens to sit there', () => {
  const r = judge({ reports: [toyReport()], marks: [mark(12, 'is defined'), mark(3, 'no such test')] });
  assert.deepEqual(titles(r.canGo), ['is defined']);
  assert.equal(r.canGo[0].tests[0].name, 'fee is defined');
  assert.deepEqual(titles(r.notFound), ['no such test']);
});

test('a test no break reached is not proven, so it is never listed as removable', () => {
  const report = toyReport();
  report.files['src/fee.js'].mutants = report.files['src/fee.js'].mutants.filter((m) => m.location.start.line !== 6);
  report.files['src/fee.js'].mutants.pop();
  const r = judge({ reports: [report], marks: [mark(12, 'drains')] });
  assert.deepEqual(titles(r.notProven), ['drains']);
  assert.equal(r.canGo.length, 0);
});

test('nothing in a locked file can go', () => {
  const r = judge({ reports: [toyReport()], marks: [mark(7, 'is defined')], keep: { globs: ['src/**/*.test.js'] } });
  assert.deepEqual(titles(r.keep), ['is defined']);
  assert.equal(r.canGo.length, 0);
});

test('two folder reports with the same ids do not get their tests mixed up', () => {
  const other = toyReport();
  other.testFiles = { 'other/fee.test.js': other.testFiles['src/fee.test.js'] };
  other.files = { 'other/fee.js': other.files['src/fee.js'] };
  const r = judge({ reports: [toyReport(), other], marks: [mark(12, 'drains'), mark(7, 'is defined')] });
  assert.deepEqual(titles(r.putBack), ['drains']);
  assert.deepEqual(titles(r.canGo), ['is defined']);
});

test('a report that stops at the first catcher is refused', () => {
  const report = toyReport();
  report.config.disableBail = false;
  assert.throws(() => judge({ reports: [report], marks: [] }), /disableBail/);
});

test('the plain matrix gives the same answer, and gaps are counted', () => {
  const report = {
    tests: [{ id: 'a', file: 't.py', line: 1, name: 'test_a' }, { id: 'b', file: 't.py', line: 5, name: 'test_b' }],
    breaks: [
      { id: 1, file: 's.py', line: 2, what: 'force true', status: 'killed', killedBy: ['a', 'b'], coveredBy: ['a', 'b'] },
      { id: 2, file: 's.py', line: 3, what: 'drop return', status: 'survived', coveredBy: ['a'] },
    ],
  };
  const marks = [{ file: 't.py', line: 1, title: 'test_a', reason: 'copy' }, { file: 't.py', line: 5, title: 'test_b', reason: 'copy' }];
  const r = judge({ reports: [report], marks });
  assert.equal(r.putBack.length, 1);
  assert.equal(r.canGo.length, 1);
  assert.equal(r.unnoticed.count, 1);
  assert.match(toText(r), /Breaks no test noticed: 1/);
});
