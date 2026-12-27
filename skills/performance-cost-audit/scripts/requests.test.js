const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readUrl, parseInput, analyse, render } = require('./requests');

const script = path.join(__dirname, 'requests.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'requests-'));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

const SECRETS = ['SECRETQUERY', 'SECRETPASS', 'SECRETHEADER', 'SECRETCOOKIE', 'SECRETBODY', 'SECRETBARE', 'SECRETFRAG',
  'sk_live_4f9aQ2bX7cLm9PzR', 'someone@example.com', 'eyJhbGciOiJIUzI1NiJ9', 'SECRETDATA'];

const entry = (url, extra = {}) => ({
  startedDateTime: '2026-01-01T00:00:00.000Z', time: 100,
  request: {
    method: 'GET', url, headers: [{ name: 'authorization', value: 'SECRETHEADER' }],
    cookies: [{ name: 'session', value: 'SECRETCOOKIE' }], postData: { text: 'SECRETBODY' },
  },
  response: { status: 200, headersSize: 100, bodySize: 900, content: { size: 2000, mimeType: 'application/json', text: 'SECRETBODY' } },
  ...extra,
});

test('no secret reaches the screen or the JSON file', () => {
  const dir = tmp();
  const file = path.join(dir, 'a.har');
  const urls = [
    'https://user:SECRETPASS@api.example.com/v1/me?access_token=SECRETQUERY&SECRETBARE#SECRETFRAG',
    'https://api.example.com/reset/sk_live_4f9aQ2bX7cLm9PzR',
    'https://api.example.com/users/someone@example.com',
    'https://api.example.com/s/eyJhbGciOiJIUzI1NiJ9.abc.def',
    'data:text/plain,SECRETDATA',
  ];
  fs.writeFileSync(file, JSON.stringify({ log: { entries: [...urls, ...urls].map((u) => entry(u, { response: { status: 404 } })) } }));
  const out = path.join(dir, 'out.json');
  const r = run(file, '--json', out);
  assert.equal(r.status, 0, r.stderr);
  const everything = r.stdout + r.stderr + fs.readFileSync(out, 'utf8');
  for (const s of SECRETS) assert.ok(!everything.includes(s), `${s} leaked`);
  assert.match(r.stdout, /api\.example\.com\/v1\/me\?access_token&:param/);
});

test('a broken file is reported without quoting it', () => {
  const file = path.join(tmp(), 'broken.har');
  fs.writeFileSync(file, '{"token": SECRETQUERY');
  const r = run(file);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.ok(!(r.stdout + r.stderr).includes('SECRET'));
});

test('repeats are compared on the full url, ids are folded, sizes can be unknown', () => {
  const list = [
    { method: 'get', url: 'https://a.test/items/1', ms: 100, bytes: 500, start: 0 },
    { method: 'GET', url: 'https://a.test/items/2', ms: 300, bytes: -1, start: 50 },
    { method: 'GET', url: 'https://a.test/items/3', ms: 50, start: 500 },
    { method: 'GET', url: 'https://a.test/search?q=one', ms: 10, bytes: 10, start: 0 },
    { method: 'GET', url: 'https://a.test/search?q=two', ms: 10, bytes: 10, start: 0 },
    { method: 'GET', url: 'https://a.test/search?q=two', ms: 10, bytes: 10, start: 0 },
    { method: 'GET', url: 'https://a.test/big.jpg', ms: 10, bytes: 300000, start: 0 },
    { method: 'GET', url: 'https://a.test/gone', ms: 10, bytes: 10, start: 0, status: 404 },
    { method: 'GET', url: 'https://a.test/gone', ms: 10, bytes: 10, start: 0, status: 404 },
  ];
  const r = analyse(parseInput(list));
  assert.equal(r.count, 9);
  assert.equal(r.bytes, 500 + 30 + 300000 + 20);
  assert.equal(r.sizeUnknown, 2);
  assert.equal(r.wallMs, 550);
  assert.deepEqual(r.repeats.map((x) => x.count), [2, 2]);
  assert.deepEqual(r.sameShape, [{ count: 3, method: 'GET', url: 'a.test/items/:id' }]);
  assert.equal(r.bigImages.length, 1);
  assert.equal(r.clientErrors[0].count, 2);
  assert.equal(r.repeatedFailures[0].count, 2);
  assert.match(render(r), /\+ 2 of size unknown/);
});

test('ids of every kind become :id, and a plain name stays', () => {
  assert.equal(readUrl('https://a.test/u/550e8400-e29b-41d4-a716-446655440000/f/9f8a7b6c5d4e3f2a1b0c').path, '/u/:id/f/:id');
  assert.equal(readUrl('https://a.test/photos/12.jpg').path, '/photos/:id.jpg');
  assert.equal(readUrl('https://a.test/api/v2/settings').path, '/api/v2/settings');
});

test('a HAR with sizes of -1 does not spoil the totals, and an empty one works', () => {
  const calls = parseInput({ log: { entries: [entry('https://a.test/x', { response: { status: 200, bodySize: -1, headersSize: -1 } })] } });
  const r = analyse(calls);
  assert.equal(r.bytes, 0);
  assert.equal(r.sizeUnknown, 1);
  assert.equal(analyse([]).wallMs, null);
  assert.throws(() => parseInput({ nothing: true }), /not a HAR/);
});

test('pictures named by id are not an N+1 lead, and each call can be found again by its number', () => {
  const pic = (id, bytes) => ({ method: 'GET', url: `https://cdn.example.com/p/${id}.jpg`, ms: 5, bytes, start: 0 });
  const row = (id) => ({ method: 'GET', url: `https://api.example.com/users/${id}`, ms: 5, bytes: 10, start: 0 });
  const r = analyse(parseInput([pic(11, 300000), row(1), pic(22, 900000), row(2)]));
  assert.deepEqual(r.sameShape.map((x) => x.url), ['api.example.com/users/:id']);
  assert.deepEqual(r.bigImages.map((x) => x.n), [3, 1]);
  assert.match(render(r), /cdn\.example\.com\/p\/:id\.jpg {2}\(call 3\)/);
});
