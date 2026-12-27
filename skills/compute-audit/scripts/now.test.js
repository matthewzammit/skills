// Run with: node --test skills/compute-audit/scripts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { runner, swapMac, memLinux, diskFrom, etimeSeconds, topRows, programName, snapshot, text } = require('./now.js');

const TOP = `Processes: 5 total
PhysMem: 23G used.

PID    COMMAND          MEM   CMPRS
100    Google Chrome    411M  150M
101    Google Chrome He 1G+   40M
200    node             2048M 0B
300    launchd_sim      10M   0B
301    MyApp            500M  0B
400    odd name (here)  880K- 0B
`;
const PS = `  100     1 02-01:00:00 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  101   100    01:00:00 /Applications/Google Chrome.app/Contents/Frameworks/x/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper
  200     1 03-00:00:00 /opt/bin/node /Users/me/server.js --token=hunter2secret
  300     1 01-02:00:00 /Library/Developer/CoreSimulator/Volumes/iOS/usr/libexec/launchd_sim
  301   300    01:00:00 /Users/me/Library/Developer/CoreSimulator/Devices/A/data/MyApp.app/MyApp
  400     1       05:00 tool serve hunter2secret
`;
const UCOMM = `  100 Google Chrome
  101 Google Chrome He
  200 node
  300 launchd_sim
  301 MyApp
  400 tool
`;
const ANSWERS = {
  'df -kP': 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s5 482797652 424897424 27981980 94% /System/Volumes/Data\n',
  'sysctl vm.swapusage': 'vm.swapusage: total = 16384.00M  used = 14854.12M  free = 1529.88M  (encrypted)\n',
  'memory_pressure -Q': 'System-wide memory free percentage: 34%\n',
  'ps -axo pid=,ppid=,etime=,comm=': PS,
  'ps -axo pid=,ucomm=': UCOMM,
  'top -l 1': TOP,
};
const fake = (answers) => (cmd, args) => {
  const line = `${cmd} ${args.join(' ')}`;
  const key = Object.keys(answers).find((k) => line.startsWith(k));
  if (!key) throw Object.assign(new Error(`no ${line}`), { status: 127 });
  return answers[key];
};
const env = (answers) => ({ platform: 'darwin', cores: 8, ramGb: 24, loadavg: () => [30.123, 8, 4], run: runner(fake(answers)), cwd: '/repo', home: '/Users/me' });

test('the parsers read macOS and Linux formats', () => {
  assert.deepStrictEqual(swapMac('total = 4096,00M  used = 2048,00M  free = 1.00M'), { total_gb: 4, used_gb: 2 });
  assert.deepStrictEqual(memLinux('MemTotal:       16000000 kB\nMemAvailable:    4000000 kB\nSwapTotal:       8388608 kB\nSwapFree:        2097152 kB\n'), { swap: { total_gb: 8, used_gb: 6 }, freePct: 25 });
  assert.strictEqual(diskFrom('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/a 104857600 0 10485760 90% /Volumes/My Disk').free_gb, 10);
  assert.strictEqual(diskFrom(null), null);
  assert.deepStrictEqual(['05:00', '01:00:00', '02-01:00:00', 'x'].map(etimeSeconds), [300, 3600, 176400, null]);
  assert.strictEqual(topRows(TOP).get(101).bytes, 1024 ** 3);
  assert.strictEqual(topRows(TOP).get(400).name, 'odd name (here)');
});

test('a program name never carries arguments, and keeps its spaces', () => {
  assert.strictEqual(programName('/opt/bin/node /Users/me/server.js --token=abc', 'node'), 'node');
  assert.strictEqual(programName('tool serve hunter2secret', 'tool'), 'tool');
  assert.strictEqual(programName('/opt/bin/tool serve hunter2secret', 'tool'), 'tool');
  assert.strictEqual(programName('sshd: someone@ttys000', 'sshd'), 'sshd');
  assert.strictEqual(programName('/Library/A B/Creative Cloud Content Manager', 'Creative Cloud C'), 'Creative Cloud Content Manager');
  assert.strictEqual(programName('/Users/me/.local/share/claude/versions/2.1.5', '2.1.5'), 'claude');
});

test('the snapshot groups memory by app, finds old servers and simulators, and prints no argument', () => {
  const git = {
    'git worktree list': 'worktree /repo\nHEAD aaa\nbranch refs/heads/main\n\nworktree /repo-b\nHEAD bbb\n\nworktree /repo-c\nHEAD ccc\n',
    'git symbolic-ref': 'refs/remotes/origin/main\n',
    'git log -1': '2026-10-20\n',
    'git merge-base --is-ancestor bbb': '',
  };
  const S = snapshot(env({ ...ANSWERS, ...git }));
  assert.strictEqual(S.calm, false);
  assert.deepStrictEqual(S.load, [30.12, 8, 4]);
  assert.deepStrictEqual(S.memory.map((g) => [g.name, g.processes]), [['node', 1], ['Google Chrome', 2], ['iOS simulator', 2], ['tool', 1]]);
  assert.deepStrictEqual(S.memory.slice(0, 2).map((g) => [g.name, g.gb]), [['node', 2], ['Google Chrome', 1.4]]);
  assert.deepStrictEqual(S.long_lived.map((p) => [p.name, p.processes, p.oldest_days]), [['node', 1, 3], ['iOS simulator (1 booted)', 2, 1.1]]);
  assert.deepStrictEqual(S.worktrees.list.map((w) => [w.merged, w.last_commit]), [['main checkout', '2026-10-20'], ['merged', '2026-10-20'], ['could not read', '2026-10-20']]);
  assert.strictEqual(S.worktrees.base, 'origin/main');
  const all = `${text(S, '/Users/me')}${JSON.stringify(S)}`;
  assert.ok(!all.includes('hunter2secret') && !all.includes('server.js') && !all.includes('--token'));
});

test('every outside command can fail without a crash', () => {
  const S = snapshot(env({}));
  assert.deepStrictEqual([S.swap, S.disk, S.free_pct, S.memory, S.long_lived, S.worktrees], [null, null, null, null, null, null]);
  assert.match(text(S), /Swap: could not read\. Free memory: could not read\. Disk: could not read\./);
});

test('with no names from ps there is no memory list, and Linux uses RSS', () => {
  const { 'ps -axo pid=,ucomm=': gone, ...rest } = ANSWERS;
  assert.strictEqual(snapshot(env(rest)).memory, null);
  const L = snapshot({
    ...env({ 'ps -eo': '  10 1 2-00:00:00 1048576 node\n  11 1 05:00 512000 Web Content\n', 'df -kP': ANSWERS['df -kP'] }),
    platform: 'linux', readFile: () => { throw new Error('no /proc'); },
  });
  assert.deepStrictEqual(L.memory.map((g) => [g.name, g.gb]), [['node', 1], ['Web Content', 0.49]]);
  assert.deepStrictEqual([L.swap, L.free_pct], [null, null]);
});

test('Windows is refused, and the time budget stops further commands', () => {
  assert.match(text(snapshot({ platform: 'win32' })), /not supported/);
  let now = 0;
  const run = runner(() => { now += 6000; return 'ok'; }, () => now, 10000);
  assert.deepStrictEqual([run('a', []), run('b', []), run('c', [])], ['ok', 'ok', null]);
});
