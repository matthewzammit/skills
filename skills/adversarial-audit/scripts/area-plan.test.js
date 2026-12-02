// Run with: node --test skills/adversarial-audit/scripts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { matcher, classify, applyBudget, fullPassDue, parseNumstat, plan } = require('./area-plan.js');

const row = (over) => ({
  name: 'a',
  risk: 'medium',
  changedLines: 0,
  sizeLines: 1000,
  guardsTouched: [],
  today: '2026-12-07',
  ...over,
});

test('matcher: folder, exact file and globs', () => {
  assert.ok(matcher('src/auth/')('src/auth/x/y.ts'));
  assert.ok(!matcher('src/auth/')('src/authz.ts'));
  assert.ok(matcher('src/a.ts')('src/a.ts'));
  assert.ok(matcher('src/lib/session*.ts')('src/lib/sessionStamp.ts'));
  assert.ok(!matcher('src/lib/session*.ts')('src/lib/x/session.ts'));
  assert.ok(matcher('src/**/*.sql')('src/db/m/1.sql'));
  assert.ok(matcher('src/**/*.sql')('src/1.sql'));
});

test('an untouched area is skipped, at no cost', () => {
  assert.strictEqual(classify(row()).route, 'skip');
});

test('a small change is a delta: only the changes and their neighbours', () => {
  assert.strictEqual(classify(row({ changedLines: 40 })).route, 'delta');
});

test('a quarter of the area changed reads the whole area, old code included', () => {
  const r = classify(row({ changedLines: 250 }));
  assert.strictEqual(r.route, 'full');
  assert.match(r.reasons[0], /25% of the area/);
});

test('a big change reads the whole area even when the area is huge', () => {
  assert.strictEqual(classify(row({ changedLines: 400, sizeLines: 20000 })).route, 'full');
});

test('a high-risk area has a lower bar', () => {
  assert.strictEqual(classify(row({ changedLines: 120 })).route, 'delta');
  assert.strictEqual(classify(row({ changedLines: 120, risk: 'high' })).route, 'full');
});

test('an area read in full recently is not read again, unless half of it changed', () => {
  const recent = row({ changedLines: 300, lastFullReadDate: '2026-11-30' });
  assert.strictEqual(classify(recent).route, 'delta');
  assert.strictEqual(classify({ ...recent, changedLines: 600 }).route, 'full');
  assert.strictEqual(classify({ ...recent, lastFullReadDate: '2026-10-01' }).route, 'full');
});

test('a changed guard brings the area in, even with nothing else changed', () => {
  const r = classify(row({ guardsTouched: ['src/auth/session.ts:120'] }));
  assert.strictEqual(r.route, 'delta');
  assert.match(r.reasons.join(), /guard changed/);
});

test('the budget keeps the riskiest full reads and defers the rest', () => {
  const rows = [
    { name: 'low', risk: 'low', route: 'full', share: 0.9, reasons: [] },
    { name: 'high', risk: 'high', route: 'full', share: 0.3, reasons: [] },
    { name: 'mid', risk: 'medium', route: 'full', share: 0.5, reasons: [] },
    { name: 'none', risk: 'high', route: 'skip', share: 0, reasons: [] },
  ];
  const out = applyBudget(rows, 2);
  const by = Object.fromEntries(out.map((r) => [r.name, r]));
  assert.strictEqual(by.high.route, 'full');
  assert.strictEqual(by.mid.route, 'full');
  assert.strictEqual(by.low.route, 'delta');
  assert.strictEqual(by.low.deferred, true);
  assert.strictEqual(by.none.route, 'skip');
});

test('a full pass is due on age, on spread or on a stale map', () => {
  const base = { daysSinceFull: 10, areasChangedALot: 1, areaCount: 10, unmappedFiles: 0, unmappedLines: 0 };
  assert.deepStrictEqual(fullPassDue(base), []);
  assert.match(fullPassDue({ ...base, daysSinceFull: 91 })[0], /91 days/);
  assert.match(fullPassDue({ ...base, areasChangedALot: 4 })[0], /4 of 10 areas/);
  assert.match(fullPassDue({ ...base, unmappedFiles: 10 })[0], /map is out of date/);
  assert.match(fullPassDue({ ...base, unmappedLines: 1000 })[0], /map is out of date/);
});

test('numstat: renames, binaries and lock files', () => {
  const m = parseNumstat('3\t1\tsrc/a.ts\n-\t-\tfont.woff2\n10\t0\tsrc/{old => new}/b.ts\n500\t2\tpackage-lock.json\n');
  assert.strictEqual(m.get('src/a.ts'), 4);
  assert.strictEqual(m.get('font.woff2'), 0);
  assert.strictEqual(m.get('src/new/b.ts'), 10);
  assert.ok(!m.has('package-lock.json'));
});

test('numstat: docs, images and tests are never attack surface; a repo can ignore more', () => {
  const m = parseNumstat('5\t0\tdocs/a.md\n5\t0\tsrc/a.test.ts\n5\t0\tsrc/__tests__/b.ts\n5\t0\ticon.png\n5\t0\t.claude/hooks/x.sh\n5\t0\tsrc/a.ts\n', (f) => f.startsWith('.claude/'));
  assert.deepStrictEqual([...m.keys()], ['src/a.ts']);
});

test('plan: routes, unmapped files and the reminder together', () => {
  const ledger = {
    lastFullPass: { date: '2026-12-01' },
    areas: [
      { name: 'auth', risk: 'high', paths: ['src/auth/'], guards: ['src/auth/guard.ts:9'] },
      { name: 'ui', paths: ['src/ui/'] },
    ],
  };
  const changed = new Map([['src/auth/guard.ts', 2], ['src/new/thing.ts', 50]]);
  const sizes = new Map([['src/auth/guard.ts', 100], ['src/auth/b.ts', 900], ['src/ui/x.tsx', 500]]);
  const out = plan({ ledger, changed, sizes, sinceFull: changed, today: '2026-12-07' });
  const by = Object.fromEntries(out.rows.map((r) => [r.name, r]));
  assert.strictEqual(by.auth.route, 'delta');
  assert.deepStrictEqual(by.auth.guardsTouched, ['src/auth/guard.ts:9']);
  assert.strictEqual(by.ui.route, 'skip');
  assert.deepStrictEqual(out.unmapped, ['src/new/thing.ts']);
  assert.deepStrictEqual(out.fullPassDue, []);
});

test('the command reads a real repo and changes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'area-plan-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  g('init', '-q');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, 'src/auth'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/auth/s.ts'), 'a\n'.repeat(100));
  g('add', '.');
  g('commit', '-qm', 'one');
  const start = g('rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(dir, 'src/auth/s.ts'), 'b\n'.repeat(60) + 'a\n'.repeat(40));
  g('commit', '-qam', 'two');
  fs.mkdirSync(path.join(dir, 'records'));
  const ledger = {
    lastFullPass: { commit: start, date: new Date().toISOString().slice(0, 10) },
    areas: [{ name: 'auth', risk: 'high', paths: ['src/auth/'] }],
  };
  fs.writeFileSync(path.join(dir, 'records/areas.json'), JSON.stringify(ledger));
  const before = g('status', '--porcelain');
  const out = execFileSync('node', [path.join(__dirname, 'area-plan.js'), '--records', 'records', '--json'], {
    cwd: dir,
    encoding: 'utf8',
  });
  const result = JSON.parse(out);
  assert.strictEqual(result.rows[0].route, 'full');
  assert.strictEqual(result.rows[0].changedLines, 120);
  assert.strictEqual(g('status', '--porcelain'), before);
  fs.rmSync(dir, { recursive: true, force: true });
});
