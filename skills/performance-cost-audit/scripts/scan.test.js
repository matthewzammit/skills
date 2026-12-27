const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { leadsIn, scan, estimate } = require('./scan');

const script = path.join(__dirname, 'scan.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

function repo(files) {
  const root = tmp();
  execFileSync('git', ['init', '-q', root]);
  for (const [p, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), content);
  }
  execFileSync('git', ['-C', root, 'add', '-A']);
  return root;
}

test('finds big files and exact copies, with spaces, unicode and binary content', () => {
  const picture = Buffer.from([0, 255, 137, 80, 0, 1, 2, 3].concat(Array(2000).fill(7)));
  const root = repo({
    'assets/a photo.png': picture,
    'assets/naïve café.png': picture,
    'assets/small.png': Buffer.from([1]),
    'fonts/x.woff2': Buffer.alloc(10),
    'node_modules/dep/big.png': Buffer.alloc(5000),
    'tests/fixture.png': Buffer.alloc(5000),
    'package-lock.json': '{}',
  });
  const r = scan(root);
  assert.equal(r.totals.images.count, 3);
  assert.equal(r.totals.data.count, 0);
  assert.equal(r.totals.fonts.count, 1);
  assert.deepEqual(r.duplicates, [{ bytes: 2008, wasted: 2008, paths: ['assets/a photo.png', 'assets/naïve café.png'] }]);
  const out = run('--root', root);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /naïve café\.png/);
  assert.match(out.stdout, /leads, not findings/);
});

test('leads point at file and line, and skip comments, strings and tests', () => {
  const root = repo({
    'src/a.js': [
      'setInterval(tick, 1000);',
      '// setInterval in a comment, console.log too',
      "const s = 'console.log(1)';",
      'for (const id of ids) {',
      '  await load(id);',
      '}',
      'for await (const x of stream) { use(x); }',
      "db.query('SELECT * FROM users');",
      'repo.findMany();',
      'console.log(user);',
    ].join('\n'),
    'src/a.test.js': 'console.log(1); setInterval(x, 1);',
    'src/job.py': 'async def f():\n    for i in ids:\n        await get(i)\n    await done()\n',
    'ci.yml': 'on:\n  schedule:\n    - cron: "* * * * *"\n',
  });
  const { leads } = scan(root);
  assert.deepEqual(leads.polling.sort(), ['ci.yml:3', 'src/a.js:1']);
  assert.deepEqual(leads.awaitInLoop.sort(), ['src/a.js:5', 'src/job.py:3']);
  assert.deepEqual(leads.selectAll, ['src/a.js:8']);
  assert.deepEqual(leads.noLimit, ['src/a.js:9']);
  assert.deepEqual(leads.consoleLog, ['src/a.js:10']);
});

test('an await after a loop is not inside it, and a one line loop counts', () => {
  assert.deepEqual(leadsIn('a.ts', 'for (;;) { n++; }\nawait save();').awaitInLoop, []);
  assert.deepEqual(leadsIn('a.ts', 'for (const a of b) await save(a);').awaitInLoop, [1]);
  assert.deepEqual(leadsIn('a.ts', 'items.forEach(async (a) => {\n  await save(a);\n});').awaitInLoop, [2]);
});

test('file contents never reach the output or the JSON file', () => {
  const root = repo({
    'src/a.js': 'console.log("https://u:SECRETPASS@a.test/?token=SECRETQUERY");\n',
    'data/keys.json': '{"k":"SECRETDATA"}',
  });
  const json = path.join(tmp(), 'out.json');
  const r = run('--root', root, '--json', json);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!(r.stdout + r.stderr + fs.readFileSync(json, 'utf8')).includes('SECRET'));
});

test('an empty repo works, and a plain folder is a clear error', () => {
  const empty = run('--root', repo({}));
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /0 files/);
  const plain = run('--root', tmp());
  assert.equal(plain.status, 1);
  assert.match(plain.stderr, /is not a git repository/);
});

test('the build folder is listed when given', () => {
  const dist = tmp();
  fs.writeFileSync(path.join(dist, 'app.js'), Buffer.alloc(3000));
  assert.deepEqual(scan(repo({}), dist).build.biggest, [{ path: 'app.js', bytes: 3000 }]);
  assert.throws(() => scan(repo({}), path.join(dist, 'none')), /is not a folder/);
});

test('the estimate matches the run it came from, and shows money only with prices', () => {
  assert.deepEqual(estimate(false, null), { helpers: 4, millions: 12, minutes: 14, money: null });
  assert.equal(estimate(true, null).millions, 18);
  assert.equal(estimate(false, { cacheRead: 1, cacheWrite: 10, output: 100 }).money, 32);
  assert.equal(run('--root', repo({}), '--price-output', '5').status, 1);
});

test('docs are not weight, and a loop in a helper script is not a lead', () => {
  const loop = 'for (const x of xs) { await go(x); }';
  const r = scan(repo({ 'docs/shot.png': Buffer.alloc(9000), 'app/a.png': Buffer.alloc(9), 'scripts/x.js': loop, 'src/x.js': loop }));
  assert.deepEqual(r.files.images.map((f) => f.path), ['app/a.png']);
  assert.deepEqual(r.leads.awaitInLoop, ['src/x.js:1']);
});
