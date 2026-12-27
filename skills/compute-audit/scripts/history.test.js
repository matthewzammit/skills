// Run with: node --test skills/compute-audit/scripts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const H = require('./history.js');
const { windowFrom } = require('./common.js');
const { measureTools, heavyKinds, intervals, sweep, byKind, history, text, wholeLines, encodeProjectPath, projectFolders, readHistory } = H;

// Local times, so the clock in an `uptime` line fits on every machine.
const at = (sec) => new Date(new Date(2026, 9, 20, 10, 0, 0).getTime() + sec * 1000).toISOString();
let n = 0;
// A call as the reader leaves it, with its result already read.
const call = (startS, endS, cmd, out = '', extra = {}) => {
  const r = {
    id: `c${n++}`, session: extra.session || 's1', msg: `m${n}`, name: 'Bash', cmd, ts_use: at(startS), ts_res: endS == null ? null : at(endS),
    tool_s: endS == null ? null : endS - startS, bg: false, helper: false, ...extra,
  };
  if (endS != null) {
    r.reading = H.readingsOf(r, out);
    r.sign = signOfResult(r, out);
  }
  return r;
};
const data = (calls, ends = []) => ({ window: { from: '2026-10-19', to: '2026-10-29' }, folders: 1, files: 1, calls, ends });
// The reader's own path for a result, so signs are tested as they are made.
function signOfResult(r, out) {
  const state = H.newState();
  const win = { startIso: at(-86400), endIso: at(86400) };
  H.addRecord(state, { type: 'assistant', timestamp: r.ts_use, message: { id: 'm', content: [{ type: 'tool_use', id: r.id, name: 'Bash', input: { command: r.cmd } }] } }, 'f', win);
  H.addRecord(state, { type: 'user', timestamp: r.ts_res, message: { content: [{ type: 'tool_result', tool_use_id: r.id, content: out, is_error: r.refused }] } }, 'f', win);
  return state.calls.get(r.id).sign;
}
const MAC = { cores: 8, ramGb: 16 };
const UP = '10:00  up 3 days,  2:00, 1 user, load averages: 40.50 20.00 10.00';
const loads = (r) => r.reading.loads.map((l) => l.load);

test('macOS and Linux readings are read, also with decimal commas', () => {
  assert.deepStrictEqual(loads(call(0, 1, 'uptime', UP)), [40.5]);
  assert.deepStrictEqual(loads(call(0, 1, 'uptime', '10:00  up 3 days, 2:00, 1 user, load averages: 4,54 3,77 3,72')), [4.54]);
  assert.deepStrictEqual(loads(call(0, 1, 'uptime', ' 10:00:01 up 3 days, 2:00, 1 user, load average: 1.00, 2.00, 3.00')), [1]);
  assert.deepStrictEqual(loads(call(0, 1, 'uptime', ' 10:00:01 up 3 days, 2:00, 1 user, load average: 4,54, 3,77, 3,72')), [4.54]);
  assert.deepStrictEqual(loads(call(0, 1, 'sysctl -n vm.loadavg', '{ 3.09 2.00 1.00 }')), [3.09]);
  assert.deepStrictEqual(loads(call(0, 1, 'cat /proc/loadavg', '0.52 0.58 0.59 1/389 12345')), [0.52]);
  assert.deepStrictEqual(loads(call(0, 1, 'top -l 1 | head -12', 'Load Avg: 4.34, 4.10, 3.86 ')), [4.34]);
  const { reading: mac } = (call(0, 1, 'sysctl vm.swapusage; memory_pressure -Q; df -h /System/Volumes/Data | tail -1', [
    'vm.swapusage: total = 21504,00M  used = 20221,81M  free = 1282,19M  (encrypted)',
    'System-wide memory free percentage: 34%',
    '/dev/disk3s5   460Gi   408Gi   4,4Gi    99%    7.9M   46M   15%   /System/Volumes/Data',
  ].join('\n')));
  assert.deepStrictEqual([mac.swapGb, mac.freePct, mac.diskGb], [19.7, 34, 4.4]);
  const { reading: linux } = (call(0, 1, 'free -m; df -h /', [
    '               total        used        free      shared  buff/cache   available',
    'Mem:           16000       12000        1000         100        3000        4000',
    'Swap:           8192        6144        2048',
    'Filesystem      Size  Used Avail Use% Mounted on',
    'tmpfs           7.8G     0  7.8G   0% /dev/shm',
    '/dev/nvme0n1p2  450G  438G   12G  98% /',
  ].join('\n')));
  assert.deepStrictEqual([linux.swapGb, linux.freePct, linux.diskGb], [6, 25, 12]);
  assert.strictEqual(call(0, 1, 'free -h', 'Swap:          8.0Gi       512Mi       7.5Gi').reading.swapGb, 0.5);
  assert.strictEqual(call(0, 1, 'swapon --show', 'NAME TYPE SIZE USED PRIO\n/swapfile file 4G 2G -2').reading.swapGb, 2);
  assert.strictEqual(call(0, 1, 'df -k /', 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000000 1 10485760 99% /').reading.diskGb, 10);
});

test('a grep, cat or git of a file that mentions loads is not a reading', () => {
  const doc = `The case: ${UP}\n${UP}\nload averages: 419.43 219.37 179.96\nvm.swapusage: total = 100.00M  used = 90000.00M  free = 1.00M`;
  for (const cmd of ['grep -n "load averages" docs/audit.md', 'cat docs/audit.md | head', 'git show HEAD:docs/audit.md', 'sed -n 1,9p "uptime notes.md"', 'echo "run uptime"']) {
    assert.deepStrictEqual(call(0, 1, cmd, doc).reading, { loads: [], swapGb: null, freePct: null, diskGb: null, stale: 0 }, cmd);
  }
  // A real uptime beside a log that holds an old line: the old clock does not fit, and the log's swap is not read.
  const { reading: mixed } = (call(0, 1, 'cat old.log; uptime', `03:15  up 1 day, load averages: 300.00 1.00 1.00\nvm.swapusage: total = 100.00M  used = 90000.00M\n${UP}`));
  assert.deepStrictEqual([mixed.loads.map((l) => l.load), mixed.swapGb, mixed.stale], [[40.5], null, 1]);
  // Words about a load inside a sentence are not an uptime line.
  assert.deepStrictEqual(loads(call(0, 1, 'uptime', 'load averages: 400 was seen here, load averages: 1 2 3 and more')), []);
});

test('a script may print an uptime line, and a measuring tool inside $( ) counts', () => {
  assert.deepStrictEqual(loads(call(0, 1, 'npm run sim:up 2>/dev/null', UP)), [40.5]);
  assert.deepStrictEqual([...measureTools('echo "now: $(uptime)"')], ['uptime']);
  assert.deepStrictEqual([...measureTools('cat $S/log.* 2>/dev/null; uptime')], ['uptime']);
  assert.deepStrictEqual([...measureTools('timeout 5 df -h')], ['df']);
});

test('the lines beside a cut are not read: half a line may be half a number', () => {
  const out = 'load averages: 41.00 1.00 1.00\nload averages: 40.00 30.00 2\n... [1,234 characters truncated] ...\n9.00 1.00 1.00\nload averages: 50.00 1.00 1.00';
  assert.deepStrictEqual(loads(call(0, 1, 'uptime', out)), [41, 50]);
  assert.deepStrictEqual(wholeLines('a\nhalf\n...'), ['a']);
});

test('heavy kinds come from the programs a command runs', () => {
  const kinds = (cmd, extra) => [...heavyKinds(call(0, 1, cmd, '', extra)).keys()].sort();
  assert.deepStrictEqual(kinds('cd a && npm run typecheck && npm test 2>&1 | tail -5'), ['tests', 'typecheck']);
  assert.deepStrictEqual(kinds('npx eslint src; git push'), ['lint', 'push']);
  assert.deepStrictEqual(kinds('npm run -s with-timeout -- 900 npx expo run:ios'), ['native build']);
  assert.deepStrictEqual(kinds('nice -n 10 npx vitest run'), ['tests']);
  assert.deepStrictEqual(kinds('npm ci'), ['install']);
  assert.deepStrictEqual(kinds('git push --no-verify origin jest-speed'), ['push']);
  assert.deepStrictEqual(kinds('API=1 npm run validate'), ['full gate']);
  assert.deepStrictEqual(kinds('npm run -s verify:plan'), []);
  assert.deepStrictEqual([...heavyKinds(call(0, 1, './queue.sh checks -- npx jest a.test.js')).values()], ['npx jest']);
  for (const cmd of ['grep -rn jest src', 'pkill -f jest', 'cat package.json | grep "npm test"', 'git commit -m "run npm test"', 'npx tsc --version',
    'gh run list --branch jest-speed', 'echo npm test', 'git push origin --delete old', "python3 - <<'E'\nimport os  # jest\nE"]) assert.deepStrictEqual(kinds(cmd), [], cmd);
  assert.deepStrictEqual(kinds('gh run view 1 --log | grep "npm run validate"'), []);
});

test('overlap counts only calls whose start and end are known', () => {
  const calls = [
    call(0, 600, 'npm test'),
    call(300, 900, 'npx eslint .', '', { session: 's2' }),
    call(400, 401, 'npm test', '', { id: 'bg1', bg: true, session: 's3' }),
    call(400, 401, 'npm test', '', { id: 'bg2', bg: true }),
    call(100, null, 'npm test'),
    call(100, 101, 'npm test > log 2>&1 &'),
    call(100, 4000, 'npm test'),
    call(100, 101, 'npm test', 'blocked by hook', { refused: true }),
  ];
  const { list, left } = intervals(data(calls, [{ use_id: 'bg1', ts: at(500) }]));
  assert.deepStrictEqual(list.map((x) => x.kind), ['tests', 'lint', 'tests']);
  assert.deepStrictEqual(left, { no_result: 1, background_no_end: 2, background_too_long: 0, waits_and_stalls: 1 });
  const o = sweep(list);
  assert.deepStrictEqual(o.minutes, { 1: 10, 2: 3.3, 3: 1.7, '4+': 0 });
  assert.strictEqual(o.peak.jobs, 3);
  assert.strictEqual(o.peak.at, at(400));
  assert.deepStrictEqual(byKind(list).map((k) => [k.kind, k.n, k.alone_n, k.alone_median_s, k.overlapped_n]), [['tests', 2, 0, null, 2], ['lint', 1, 0, null, 1]]);
});

test('a median is given only from 10 calls up', () => {
  const calls = Array.from({ length: 10 }, (_, i) => call(i * 100, i * 100 + 20, 'npm test'));
  const [tests] = byKind(((l) => { sweep(l); return l; })(intervals(data(calls)).list));
  assert.deepStrictEqual([tests.alone_n, tests.alone_median_s, tests.overlapped_median_s], [10, 20, null]);
});

test('hard signs come from builds, tests, installs and servers, and more weakly from a log read back', () => {
  const out = 'FATAL ERROR: Reached heap limit - JavaScript heap out of memory';
  const { hard_signs: signs } = history(data([
    call(0, 1, 'npm test', out),
    call(0, 1, 'npm run build', 'Exit code 137'),
    call(0, 1, 'npm run dev', 'Error: ENOSPC: no space left'),
    call(0, 1, 'npm ci', 'sh: line 1: 4242 Killed: 9'),
    call(0, 1, 'grep -rn "heap out of memory" docs', out),
    call(0, 1, 'L=/tmp/gradle.log; grep -n Error $L | tail -5', 'java.io.IOException: No space left on device'),
    call(0, 1, 'grep -c x ~/.claude/projects/a/b.jsonl > /tmp/x.log', 'No space left on device'),
    call(0, 1, 'cat notes.md build.log', 'No space left on device'),
    call(0, 1, 'cat build.log', 'BUILD SUCCESSFUL'),
    call(0, 1, 'npm test', '137 tests passed'),
  ]), MAC);
  assert.deepStrictEqual(signs.map((s) => [s.sign, s.name]), [['out of memory', 'npm test'], ['out of memory', 'npm run build'], ['disk full', 'npm run dev'], ['out of memory', 'npm ci'], ['disk full', 'a log read back']]);
  assert.deepStrictEqual(signs.map((s) => Boolean(s.from_log)), [false, false, false, false, true]);
});

test('episodes join readings under 60 minutes apart, and the text holds program names only', () => {
  const up = (t, load) => call(t, t + 1, 'uptime', `load averages: ${load} 1.00 1.00`);
  const H = history(data([
    up(0, '30.00'), up(100, '2.00'), up(1600, '25.00'), up(9000, '24.00'),
    call(0, 1700, 'API_TOKEN=hunter2secret npm test -- --password=hunter2secret'),
    call(9100, 9101, 'df -h /', 'Filesystem Size Used Avail Use% Mounted on\n/dev/a 100G 90G 9G 90% /'),
  ]), MAC);
  assert.deepStrictEqual(H.episodes.map((e) => [e.readings, e.peak_load, e.least_disk_gb]), [[2, 30, null], [2, 24, 9]]);
  assert.deepStrictEqual(H.episodes[0].heavy, { 'npm test': 1 });
  assert.ok(!`${text(H)}${JSON.stringify(H)}`.includes('hunter2secret'));
});

test('nothing printed reads "no reading found", never 0', () => {
  const t = text(history(data([call(0, 1, 'ls')]), MAC));
  assert.match(t, /1-minute load: no reading found/);
  assert.match(t, /swap used: no reading found/);
  assert.match(t, /disk free: no reading found/);
  assert.match(t, /## Episodes \(0\)\nno reading found/);
  assert.match(t, /No heavy call found/);
});

test('the reader takes main and helper files, counts a copied record once, and ends background jobs', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compute-'));
  const folder = path.join(root, '-w-app-main');
  fs.mkdirSync(path.join(folder, 'S1', 'subagents'), { recursive: true });
  const rec = (o) => `${JSON.stringify(o)}\n`;
  const use = (id, sec, command, extra = {}) => rec({ type: 'assistant', sessionId: 'S1', timestamp: at(sec), message: { id: `m${id}`, content: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...extra } }] } });
  const result = (id, sec, content) => rec({ type: 'user', sessionId: 'S1', timestamp: at(sec), message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const image = { type: 'image', source: { data: 'A'.repeat(50000) } };
  fs.writeFileSync(path.join(folder, 'S1.jsonl'), use('a', 0, 'npm test', { run_in_background: true })
    + result('a', 1, 'Command running in background with ID: job1.')
    + use('b', 2, 'uptime') + result('b', 3, [{ type: 'text', text: UP }, image])
    + use('n', 4, 'npm test')
    + rec({ type: 'queue-operation', operation: 'enqueue', timestamp: at(600), content: '<task-notification><task-id>job1</task-id></task-notification>' })
    + 'not json "tool_use"\n');
  fs.writeFileSync(path.join(folder, 'S1', 'subagents', 'agent-x.jsonl'), use('b', 2, 'uptime') + use('h', 10, 'npx eslint .') + result('h', 20, 'ok'));
  const win = windowFrom({ from: '2026-10-19', to: '2026-10-22' });
  const d = await readHistory({ projectsDir: root, folders: ['-w-app-main'], win });
  assert.deepStrictEqual(d.calls.map((r) => r.id), ['a', 'b', 'n', 'h']);
  assert.strictEqual(d.calls[1].reading.loads[0].load, 40.5);
  assert.deepStrictEqual(d.ends.map((e) => e.use_id), ['a']);
  const out = history(d, MAC);
  assert.strictEqual(out.heavy_calls, 2);
  assert.strictEqual(out.left_out.no_result, 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('folders of this repo, its removed worktrees, and no neighbouring project', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'compute-')));
  const projects = path.join(home, 'projects');
  const parent = path.join(home, 'app');
  const main = path.join(parent, 'main');
  for (const d of [main, path.join(parent, 'other', '.git')]) fs.mkdirSync(d, { recursive: true });
  const folder = (cwdPath, firstCwd) => {
    const name = encodeProjectPath(cwdPath);
    fs.mkdirSync(path.join(projects, name), { recursive: true });
    fs.writeFileSync(path.join(projects, name, 's.jsonl'), `${JSON.stringify({ cwd: firstCwd || cwdPath })}\n`);
    return name;
  };
  const mine = [folder(main), folder(path.join(parent, 'gone')), folder(path.join(parent, 'moved'), main)];
  folder(path.join(parent, 'other'));
  folder(path.join(home, 'elsewhere'));
  assert.deepStrictEqual(projectFolders(projects, { worktrees: [main] }).sort(), mine.sort());
  fs.rmSync(home, { recursive: true, force: true });
});
