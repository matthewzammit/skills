/**
 * Small helpers for the compute-audit scripts: arguments, the window, simple statistics and masking of secrets.
 * Node 18 or newer, no dependencies.
 */
/** `--key value` and `--flag` pairs into an object. A key given twice becomes an array. */
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    // zsh does not split an unquoted $VAR, so `node x.js $ARGS` arrives as one argument and the options vanish.
    if (/\s/.test(key)) throw new Error(`one option per argument, got "${a.slice(0, 60)}" (in zsh, put the options in an array)`);
    const next = argv[i + 1];
    const value = next === undefined || next.startsWith('--') ? true : (i++, next);
    if (key in out) out[key] = [].concat(out[key], value);
    else out[key] = value;
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
/** A Date as a local YYYY-MM-DD. */
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local midnight of a YYYY-MM-DD. */
function parseDay(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s));
  if (!m) throw new Error(`not a date (YYYY-MM-DD): ${s}`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/**
 * The window in local time, start inclusive, end exclusive. `--from`/`--to`: any dates (`--to` is the day after the
 * last day). Else `--days N` (28): the last N days with today, because today's freeze is often the reason to look.
 */
function windowFrom(args, now = new Date()) {
  let start;
  let end;
  if (args.from || args.to) {
    if (!args.from || !args.to) throw new Error('give both --from and --to (YYYY-MM-DD, --to is exclusive)');
    start = parseDay(args.from);
    end = parseDay(args.to);
  } else {
    const days = args.days === undefined ? 28 : Number(args.days);
    if (!(days >= 1)) throw new Error('--days must be 1 or more');
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - days);
  }
  if (!(end > start)) throw new Error('the window ends before it starts');
  return { start, end, from: localDay(start), to: localDay(end), startIso: start.toISOString(), endIso: end.toISOString() };
}

/** Milliseconds since the epoch for an ISO timestamp, or null. */
const ms = (s) => (s ? Date.parse(s) : null);

function median(xs) {
  const v = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return round(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2, 1);
}
const round = (x, d = 1) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);
const sum = (xs) => xs.reduce((a, b) => a + (b || 0), 0);
/** The last line of every script: how long it ran, on stderr. */
function printElapsed(stream = process.stderr) {
  stream.write(`elapsed ${Math.round(process.uptime())} s\n`);
}

/** A shell command without its heredoc bodies and terminators; the opener line (and what it chains) stays. */
function stripHeredocBodies(cmd) {
  return String(cmd).replace(/(<<-?[ \t]*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/g, '$1');
}

/** Mask anything that looks like a secret before it is stored or printed. */
function redact(s) {
  if (!s) return s;
  return String(s)
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|pk_[A-Za-z0-9_]{20,})\b/g, '<secret>')
    .replace(/((?:authorization|x-api-key|api[_-]?key|token|password|secret)["']?\s*[:=]\s*["']?)(?:bearer\s+)?[^\s"'&]{8,}/gi, '$1<secret>')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi, '$1<secret>');
}

module.exports = { parseArgs, windowFrom, parseDay, localDay, ms, median, round, sum, printElapsed, redact };
