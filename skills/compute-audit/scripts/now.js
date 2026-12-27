#!/usr/bin/env node
/**
 * A read-only snapshot of this computer, under 20 s: load, swap, free memory, disk, memory by app, development
 * processes left running for days, and this repo's git worktrees. macOS and Linux. Run it from the repo root.
 *
 *   node now.js [--json out.json]
 *
 * It never prints or stores a command line, an argument or an environment: program and app names only.
 * - macOS memory is `top`'s footprint, which counts compressed and swapped pages (`ps` RSS hides them).
 *   Linux memory is RSS, so swapped pages are not in it.
 * - A command that fails or runs out of time gives "could not read", and the rest goes on.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs, round, redact, printElapsed } = require('./common.js');

const TOTAL_MS = 18000;
const EACH_MS = 5000;
const DAY_S = 86400;
const GB = 1024 ** 3;
const LINES = { loadPerCore: 3, swapOfRam: 0.5 };
// Programs that agents and editors leave running: servers, bundlers, build daemons, emulators, simulators, databases.
const DEV = /^(node|bun|deno|java|kotlin.*|gradle.*|qemu.*|emulator.*|adb|watchman|esbuild|ruby|puma|next-server.*|vite|webpack|metro|launchd_sim|Simulator|dockerd|com\.docker.*|postgres|redis-server|mysqld|mongod)$/i;

/** Run outside commands within one time budget. Returns null when one fails, or when the time is used up. */
function runner(exec = execFileSync, now = Date.now, budget = TOTAL_MS) {
  const end = now() + budget;
  const run = (cmd, args, opts = {}) => {
    const left = end - now();
    if (left <= 0) return null;
    try {
      return String(exec(cmd, args, {
        encoding: 'utf8', timeout: Math.min(EACH_MS, left), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, LC_ALL: 'C' }, ...opts,
      }));
    } catch (e) {
      // An exit code can be the answer (`git merge-base --is-ancestor`).
      if (opts.exitCode && e && typeof e.status === 'number') return e.status;
      return null;
    }
  };
  return run;
}

const num = (s) => Number(String(s).replace(',', '.'));
const UNIT = { B: 1, K: 1024, M: 1024 ** 2, G: GB, T: 1024 ** 4 };

/** `vm.swapusage: total = 4096.00M  used = 2840.81M ...` as { used_gb, total_gb }. */
function swapMac(text) {
  const m = /total = (\d+(?:[.,]\d+)?)([KMGT])\s+used = (\d+(?:[.,]\d+)?)([KMGT])/.exec(text || '');
  return m ? { total_gb: round((num(m[1]) * UNIT[m[2]]) / GB, 1), used_gb: round((num(m[3]) * UNIT[m[4]]) / GB, 1) } : null;
}

/** /proc/meminfo as { swap, freePct }. */
function memLinux(text) {
  const kb = (k) => {
    const m = new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(text || '');
    return m ? Number(m[1]) : null;
  };
  const [total, free, ram, avail] = ['SwapTotal', 'SwapFree', 'MemTotal', 'MemAvailable'].map(kb);
  return {
    swap: total != null && free != null ? { total_gb: round((total * 1024) / GB, 1), used_gb: round(((total - free) * 1024) / GB, 1) } : null,
    freePct: ram && avail != null ? Math.round((avail / ram) * 100) : null,
  };
}

/** `df -kP <path>`: the free space of the disk that holds it. The mount point is last and may hold spaces. */
function diskFrom(text) {
  const row = (text || '').trim().split('\n')[1];
  const m = row && /\s(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(\/.*)$/.exec(row);
  return m ? { free_gb: round((Number(m[3]) * 1024) / GB, 1), total_gb: round((Number(m[1]) * 1024) / GB, 1), mount: m[4] } : null;
}

/** `etime` ([[dd-]hh:]mm:ss) in seconds. */
function etimeSeconds(s) {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d\d)$/.exec(String(s).trim());
  return m ? Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3]) * 60 + Number(m[4]) : null;
}

/** `top -l 1 -stats pid,command,mem,cmprs` rows as a Map of pid to { name, bytes, compressed }. */
function topRows(text) {
  const out = new Map();
  const size = '(\\d+(?:[.,]\\d+)?)([BKMGT])[+-]?';
  const re = new RegExp(`^\\s*(\\d+)[*+-]?\\s+(.*?)\\s+${size}\\s+${size}\\s*$`);
  let body = false;
  for (const line of (text || '').split('\n')) {
    if (/^\s*PID\s+COMMAND/.test(line)) { body = true; continue; }
    const m = body && re.exec(line);
    if (m) out.set(Number(m[1]), { name: m[2].trim(), bytes: num(m[3]) * UNIT[m[4]], compressed: num(m[5]) * UNIT[m[6]] });
  }
  return out;
}

/** `ps` rows: pid, ppid, etime, (rss on Linux), then the program, which may hold spaces. */
function psRows(text, withRss = false) {
  const out = [];
  const re = withRss ? /^\s*(\d+)\s+(\d+)\s+([\d:-]+)\s+(\d+)\s+(.+?)\s*$/ : /^\s*(\d+)\s+(\d+)\s+([\d:-]+)\s+(.+?)\s*$/;
  for (const line of (text || '').split('\n')) {
    const m = re.exec(line);
    if (!m) continue;
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), age_s: etimeSeconds(m[3]), rss: withRss ? Number(m[4]) * 1024 : null, comm: m[withRss ? 5 : 4] });
  }
  return out;
}

const clean = (s) => String(redact(String(s).replace(/[\u0000-\u001f]/g, ''))).slice(0, 40);

/**
 * A name that is safe to print. A program can rewrite what `ps` shows as its command, with arguments in it, so the
 * kernel's own short name (`ucomm`, which holds none) decides; the path only completes a name the kernel cut.
 */
function programName(comm, ucomm) {
  const file = comm.startsWith('/') ? path.basename(comm.split(/\s+(?=-|\/|\S*=)/)[0]) : comm.split(/\s+/)[0].replace(/:$/, '');
  const short = (ucomm || '').trim();
  let name = !short ? file : file === short || (short.length >= 15 && file.startsWith(short)) ? file : short;
  // A program installed as `.../<tool>/versions/1.2.3` is named after the tool.
  if (/^v?\d+(\.\d+)+$/.test(name)) name = (/\/([^/]+)\/versions\//.exec(comm) || [])[1] || 'unnamed program';
  return clean(name);
}

/** The app a path belongs to (its outermost `.app`), or null. */
const appOf = (comm) => {
  const m = comm.startsWith('/') && /\/([^/]+)\.app\//.exec(comm);
  return m ? clean(m[1]) : null;
};

const SIM_PATH = /CoreSimulator|\/Simulator\.app\/|(^|\/)launchd_sim$/;

/** Every process with its safe name, its group (app, "iOS simulator", or its own name) and the app that started it. */
function processes(rows, ucomm = new Map()) {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const ancestors = function* (r) {
    const seen = new Set();
    for (let p = byPid.get(r.ppid); p && p.pid > 1 && !seen.has(p.pid); p = byPid.get(p.ppid)) {
      seen.add(p.pid);
      yield p;
    }
  };
  return rows.map((r) => {
    const name = programName(r.comm, ucomm.get(r.pid));
    let sim = SIM_PATH.test(r.comm);
    let under = null;
    for (const p of ancestors(r)) {
      if (/(^|\/)launchd_sim$/.test(p.comm)) sim = true;
      under = under || appOf(p.comm);
    }
    return { ...r, name, group: sim ? 'iOS simulator' : appOf(r.comm) || name, under };
  });
}

/** Memory summed by group, largest first. `mem` is pid to { bytes, compressed, name }. */
function memoryGroups(procs, mem) {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const groups = new Map();
  for (const [pid, m] of mem) {
    const key = byPid.get(pid)?.group || clean(m.name);
    const g = groups.get(key) || { name: key, processes: 0, gb: 0, compressed_gb: 0 };
    g.processes++;
    g.gb += m.bytes / GB;
    g.compressed_gb += (m.compressed || 0) / GB;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.gb - a.gb).map((g) => ({ ...g, gb: round(g.gb, 2), compressed_gb: round(g.compressed_gb, 2) }));
}

/** Development processes older than a day, same name and starter summed. A booted simulator counts as one. */
function longLived(procs, mem) {
  const gbOf = (p) => (mem.get(p.pid)?.bytes || 0) / GB;
  const groups = new Map();
  const add = (key, row, age, gb, n) => {
    const g = groups.get(key) || { ...row, processes: 0, oldest_days: 0, gb: 0 };
    g.processes += n;
    g.oldest_days = Math.max(g.oldest_days, age / DAY_S);
    g.gb += gb;
    groups.set(key, g);
  };
  const simOld = procs.filter((p) => p.group === 'iOS simulator' && p.name === 'launchd_sim' && p.age_s >= DAY_S);
  if (simOld.length) {
    const all = procs.filter((p) => p.group === 'iOS simulator');
    add('sim', { name: `iOS simulator (${simOld.length} booted)`, under: null }, Math.max(...simOld.map((p) => p.age_s)), all.reduce((a, p) => a + gbOf(p), 0), all.length);
  }
  for (const p of procs) {
    // A program inside an app bundle is part of that app, not a server somebody forgot.
    if (p.group === 'iOS simulator' || p.age_s == null || p.age_s < DAY_S || !DEV.test(p.name) || appOf(p.comm)) continue;
    add(`${p.name}\n${p.under || ''}`, { name: p.name, under: p.under }, p.age_s, gbOf(p), 1);
  }
  return [...groups.values()].sort((a, b) => b.gb - a.gb).map((g) => ({ ...g, oldest_days: round(g.oldest_days, 1), gb: round(g.gb, 2) }));
}

/** `git worktree list --porcelain` as { path, head, bare }. */
function parseWorktrees(text) {
  return (text || '').split('\n\n').map((block) => {
    const lines = block.split('\n');
    const get = (k) => lines.find((l) => l.startsWith(`${k} `))?.slice(k.length + 1) || null;
    return { path: get('worktree'), head: get('HEAD'), bare: lines.includes('bare') };
  }).filter((w) => w.path && !w.bare);
}

function nodeModules(dir, lstat = fs.lstatSync) {
  try {
    if (!fs.existsSync(dir)) return 'folder missing';
    return lstat(path.join(dir, 'node_modules')).isSymbolicLink() ? 'linked' : 'real';
  } catch (e) {
    return e && e.code === 'ENOENT' ? 'none' : 'could not read';
  }
}

function worktrees(run, cwd) {
  const git = (args, opts) => run('git', args, { cwd, ...opts });
  const listed = git(['worktree', 'list', '--porcelain']);
  if (listed == null) return null;
  const ref = git(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  const base = ref ? ref.trim().replace(/^refs\/remotes\//, '')
    : ['main', 'master'].find((b) => git(['rev-parse', '--verify', '--quiet', b]) != null) || null;
  return {
    base,
    list: parseWorktrees(listed).map((w, i) => {
      const date = w.head ? git(['log', '-1', '--format=%cs', w.head]) : null;
      const status = i && base && w.head ? git(['merge-base', '--is-ancestor', w.head, base], { exitCode: true }) : null;
      // With `exitCode`, success gives the (empty) output and a failure gives the exit code.
      const merged = i === 0 ? 'main checkout' : status === '' ? 'merged' : status === 1 ? 'not merged' : 'could not read';
      return { path: w.path, last_commit: date ? date.trim() : 'could not read', merged, node_modules: nodeModules(w.path) };
    }),
  };
}

/** The whole snapshot. `env` lets a test stand in for this computer. */
function snapshot(env = {}) {
  const platform = env.platform || process.platform;
  if (platform !== 'darwin' && platform !== 'linux') return { platform, supported: false };
  const run = env.run || runner();
  const cores = env.cores || (os.availableParallelism ? os.availableParallelism() : os.cpus().length);
  const ramGb = env.ramGb || round(os.totalmem() / GB, 1);
  const S = { platform, supported: true, at: new Date().toISOString(), cores, ram_gb: ramGb };
  const load = (env.loadavg || os.loadavg)();
  S.load = load.map((x) => round(x, 2));
  S.disk = diskFrom(run('df', ['-kP', env.home || os.homedir()]));
  let procs = [];
  let mem = new Map();
  if (platform === 'darwin') {
    S.swap = swapMac(run('sysctl', ['vm.swapusage']));
    const free = /free percentage:\s*(\d+)%/.exec(run('memory_pressure', ['-Q']) || '');
    S.free_pct = free ? Number(free[1]) : null;
    const ps = run('ps', ['-axo', 'pid=,ppid=,etime=,comm=']);
    const names = run('ps', ['-axo', 'pid=,ucomm=']);
    const ucomm = new Map((names || '').split('\n').map((l) => /^\s*(\d+)\s+(.+?)\s*$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[2]]));
    const top = run('top', ['-l', '1', '-o', 'mem', '-stats', 'pid,command,mem,cmprs']);
    mem = topRows(top);
    procs = names == null ? [] : processes(psRows(ps), ucomm);
    S.memory_from = 'top footprint (counts compressed and swapped pages)';
    S.processes_read = ps != null && names != null;
  } else {
    let text = null;
    try { text = (env.readFile || ((f) => fs.readFileSync(f, 'utf8')))('/proc/meminfo'); } catch { /* could not read */ }
    const m = memLinux(text);
    S.swap = m.swap;
    S.free_pct = m.freePct;
    const ps = run('ps', ['-eo', 'pid=,ppid=,etime=,rss=,comm=']);
    const rows = psRows(ps, true);
    procs = processes(rows, new Map(rows.map((r) => [r.pid, r.comm])));
    mem = new Map(rows.map((r) => [r.pid, { name: r.comm, bytes: r.rss, compressed: 0 }]));
    S.memory_from = 'RSS from ps (swapped pages are not in it)';
    S.processes_read = ps != null;
  }
  // Names come from `ps`; without it a memory list would carry names nobody checked, so there is none.
  S.memory = S.processes_read && mem.size ? memoryGroups(procs, mem) : null;
  S.long_lived = S.processes_read ? longLived(procs, mem) : null;
  S.worktrees = worktrees(run, env.cwd || process.cwd());
  S.calm = !((S.load[0] >= LINES.loadPerCore * cores) || (S.swap && S.swap.used_gb >= LINES.swapOfRam * ramGb));
  return S;
}

function text(S, home = os.homedir()) {
  if (!S.supported) return `This computer (${S.platform}) is not supported: macOS and Linux only.`;
  const no = 'could not read';
  const out = ['# This computer now', ''];
  if (!S.calm) out.push(`NOT CALM: load ${LINES.loadPerCore} x cores or more, or half the RAM in swap. Say so first.`, '');
  out.push(
    `${S.cores} cores, ${S.ram_gb} GB of RAM. Load ${S.load.join(' ')} (1, 5, 15 minutes).`,
    `Swap: ${S.swap ? `${S.swap.used_gb} GB used` : no}. Free memory: ${S.free_pct == null ? no : `${S.free_pct}%`}. Disk: ${S.disk ? `${S.disk.free_gb} GB free of ${S.disk.total_gb}` : no}.`,
    '',
    `## Memory by app (${S.memory_from}; shared pages can be counted twice)`,
  );
  if (!S.memory) out.push(no);
  else {
    const shown = S.memory.slice(0, 15);
    out.push(...shown.map((g) => `- ${g.name}: ${g.gb} GB, ${g.processes} process(es)${g.compressed_gb >= 0.1 ? `, ${g.compressed_gb} GB of it compressed` : ''}`));
    const rest = S.memory.slice(15);
    if (rest.length) out.push(`- ${rest.length} more groups: ${round(rest.reduce((a, g) => a + g.gb, 0), 1)} GB`);
  }
  out.push('', '## Development processes older than a day');
  if (!S.long_lived) out.push(no);
  else if (!S.long_lived.length) out.push('None found.');
  else out.push(...S.long_lived.map((p) => `- ${p.name}${p.under ? ` (started by ${p.under})` : ''}: ${p.processes} process(es), up to ${p.oldest_days} day(s) old, ${p.gb} GB`));
  out.push('', '## Git worktrees of this repo');
  if (!S.worktrees) out.push(`${no} (is this a git repo?)`);
  else {
    out.push(`Merged means into ${S.worktrees.base || 'the main branch (not found)'}; a squash merge reads as not merged.`);
    out.push(...S.worktrees.list.map((w) => `- ${w.path.startsWith(`${home}/`) ? `~${w.path.slice(home.length)}` : w.path}: last commit ${w.last_commit}, ${w.merged}, node_modules ${w.node_modules}`));
  }
  return out.join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const S = snapshot();
  if (args.json) fs.writeFileSync(String(args.json), JSON.stringify(S, null, 1));
  console.log(text(S));
}

if (require.main === module) {
  try { main(); printElapsed(); } catch (e) { console.error(e.message); printElapsed(); process.exit(1); }
}

module.exports = { runner, swapMac, memLinux, diskFrom, etimeSeconds, topRows, psRows, programName, processes, memoryGroups, longLived, parseWorktrees, snapshot, text };
