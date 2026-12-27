#!/usr/bin/env node
// Join the marks with the break test: which marked tests can go, and which must stay.
const fs = require('node:fs');
const { parseArgs } = require('node:util');

const HELP = `Usage: node verdict.js --report <mutation.json> [--report ...] --marks <marks.json> [--keep <keep.json>] [--out <file.json>]
  --report  a Stryker JSON report, or the plain matrix (see references/break-test.md)
  --marks   [{"file", "line", "title", "reason"}]
  --keep    {"files": [], "globs": []}: test files where nothing is removed`;

const posix = (p) => p.replaceAll('\\', '/').replace(/^\.\//, '');

function globToRegExp(glob) {
  const body = posix(glob).split(/(\*\*\/|\*\*|\*)/).map((part) =>
    part === '**/' ? '(.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${body.join('')}$`);
}

function sourceText(source, location) {
  if (!source || !location?.end) return undefined;
  const lines = source.split('\n').slice(location.start.line - 1, location.end.line);
  if (!lines.length) return undefined;
  lines[lines.length - 1] = lines.at(-1).slice(0, location.end.column - 1);
  lines[0] = lines[0].slice(location.start.column - 1);
  return lines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

const testKey = (t) => `${t.file}\0${t.line}\0${t.name}`;

// Both input shapes become { tests: [{key, file, line, name}], breaks: [...] } with test keys, not ids.
function readReport(report) {
  if (report.testFiles && report.files) {
    const config = report.config ?? {};
    if (config.disableBail !== true || config.coverageAnalysis !== 'perTest') {
      throw new Error('this Stryker report names only the first test that noticed each break. '
        + 'Set "disableBail": true and "coverageAnalysis": "perTest" in the Stryker config and run it again.');
    }
    const byId = new Map();
    for (const [file, { tests }] of Object.entries(report.testFiles)) {
      for (const t of tests) byId.set(t.id, { file: posix(file), line: t.location?.start?.line ?? 0, name: t.name });
    }
    const breaks = Object.entries(report.files).flatMap(([file, f]) => f.mutants.map((m) => ({
      at: `${posix(file)}\0${JSON.stringify(m.location)}\0${m.mutatorName}\0${m.replacement}`,
      file: posix(file), line: m.location.start.line, from: sourceText(f.source, m.location), to: m.replacement,
      status: m.status, killedBy: m.killedBy ?? [], coveredBy: m.coveredBy ?? [],
    })));
    return withKeys(byId, breaks);
  }
  if (Array.isArray(report.tests) && Array.isArray(report.breaks)) {
    const byId = new Map(report.tests.map((t) => [t.id, { file: posix(t.file), line: t.line, name: t.name }]));
    const names = { killed: 'Killed', survived: 'Survived', timeout: 'Timeout', error: 'RuntimeError' };
    const breaks = report.breaks.map((b) => {
      if (!names[b.status]) throw new Error(`break ${b.id}: status must be killed, survived, timeout or error`);
      if (b.status === 'killed' && !b.killedBy?.length) throw new Error(`break ${b.id}: killed, but killedBy is empty`);
      return {
        at: `${posix(b.file)}\0${b.line}\0${b.what}`, file: posix(b.file), line: b.line, to: b.what,
        status: names[b.status], killedBy: b.killedBy ?? [], coveredBy: b.coveredBy ?? [],
      };
    });
    return withKeys(byId, breaks);
  }
  throw new Error('not a Stryker JSON report or a plain matrix');
}

// Ids are only unique inside one report, so swap them for file + line + name.
function withKeys(byId, breaks) {
  const key = (id) => {
    if (!byId.has(id)) throw new Error(`a break names test id "${id}", which the report does not list`);
    return testKey(byId.get(id));
  };
  return {
    tests: [...byId.values()].map((t) => ({ ...t, key: testKey(t) })),
    breaks: breaks.map((b) => ({ ...b, killedBy: b.killedBy.map(key), coveredBy: b.coveredBy.map(key) })),
  };
}

const RANK = { Killed: 3, Timeout: 2, Survived: 1, NoCoverage: 0 };

function merge(reports) {
  const tests = new Map();
  const breaks = new Map();
  for (const r of reports) {
    for (const t of r.tests) tests.set(t.key, t);
    for (const b of r.breaks) {
      const old = breaks.get(b.at);
      if (!old) { breaks.set(b.at, { ...b }); continue; }
      old.killedBy = [...new Set([...old.killedBy, ...b.killedBy])];
      old.coveredBy = [...new Set([...old.coveredBy, ...b.coveredBy])];
      if ((RANK[b.status] ?? -1) > (RANK[old.status] ?? -1)) old.status = b.status;
    }
  }
  return { tests: [...tests.values()], breaks: [...breaks.values()] };
}

const sameFile = (a, b) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
const titled = (name, title) => name === title || name.endsWith(` ${title}`);
// it.each titles hold placeholders, so their names cannot be compared.
const isTemplate = (title) => /%[sdifjop#]|\$\{?\w/.test(title);

function findTests(mark, tests) {
  const inFile = tests.filter((t) => sameFile(t.file, posix(mark.file)));
  const onLine = inFile.filter((t) => t.line === mark.line);
  // A line that holds some other title is a wrong line number: do not judge the wrong test.
  if (onLine.length && (!mark.title || isTemplate(mark.title) || onLine.some((t) => titled(t.name, mark.title)))) return onLine;
  if (!mark.title) return [];
  let byTitle = inFile.filter((t) => t.name === mark.title);
  if (!byTitle.length) byTitle = inFile.filter((t) => titled(t.name, mark.title));
  return byTitle.length === 1 ? byTitle : [];
}

const killers = (b) => (b.status === 'Killed' ? b.killedBy : b.status === 'Timeout' ? (b.killedBy.length ? b.killedBy : b.coveredBy) : []);

const byPlace = (a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1);

// Put back as few marks as possible: while some break would have no test left, take the mark that covers the most.
function choosePutBack(candidates, breaks) {
  const owner = new Map();
  for (const c of candidates) for (const t of c.tests) owner.set(t.key, c);
  let open = breaks.flatMap((b) => {
    const who = killers(b);
    return who.length && who.every((k) => owner.has(k)) ? [{ b, marks: new Set(who.map((k) => owner.get(k))) }] : [];
  });
  const putBack = new Map();
  while (open.length) {
    const tally = new Map();
    for (const o of open) for (const m of o.marks) tally.set(m, (tally.get(m) ?? 0) + 1);
    const [best] = [...tally].sort((a, b) => b[1] - a[1] || byPlace(a[0].mark, b[0].mark))[0];
    putBack.set(best, open.find((o) => o.marks.has(best)).b);
    open = open.filter((o) => !o.marks.has(best));
  }
  return putBack;
}

function judge({ reports, marks, keep = {} }) {
  const { tests, breaks } = merge(reports.map(readReport));
  const globs = (keep.globs ?? []).map(globToRegExp);
  const kept = (keep.files ?? []).map(posix);
  const isLocked = (file) => kept.some((k) => sameFile(file, k)) || globs.some((g) => g.test(file));

  const out = { canGo: [], putBack: [], notProven: [], notFound: [], keep: [] };
  const candidates = [];
  const used = new Set();
  for (const mark of marks) {
    if (!mark.file || (mark.line === undefined && !mark.title)) throw new Error('each mark needs a file, and a line or a title');
    if (isLocked(posix(mark.file))) { out.keep.push({ ...mark, why: 'the file is locked' }); continue; }
    const found = findTests(mark, tests);
    if (!found.length) { out.notFound.push(mark); continue; }
    const fresh = found.filter((t) => !used.has(t.key)); // two marks on one test count once
    fresh.forEach((t) => used.add(t.key));
    if (fresh.length) candidates.push({ mark: { ...mark, file: found[0].file, line: mark.line ?? found[0].line }, tests: fresh });
  }

  const putBack = choosePutBack(candidates, breaks);
  const removed = new Set(candidates.filter((c) => !putBack.has(c)).flatMap((c) => c.tests.map((t) => t.key)));
  const nameOf = new Map(tests.map((t) => [t.key, `${t.name} (${t.file}:${t.line})`]));

  for (const c of candidates) {
    const mine = new Set(c.tests.map((t) => t.key));
    const has = (list) => list.some((k) => mine.has(k));
    const reached = breaks.filter((b) => has(b.coveredBy) || has(b.killedBy));
    const noticed = reached.filter((b) => has(killers(b)));
    // Who caught a timed-out break is not known: say so instead of claiming proof.
    const timedOut = noticed.filter((b) => b.status === 'Timeout' && !b.killedBy.length).length;
    const item = { ...c.mark, tests: c.tests.map((t) => ({ file: t.file, name: t.name })), reached: reached.length, noticed: noticed.length, timedOut };
    if (putBack.has(c)) {
      const b = putBack.get(c);
      out.putBack.push({ ...item, break: { file: b.file, line: b.line, from: b.from, to: b.to } });
      // A test that reaches no break cannot be proven either way.
    } else if (!reached.length) {
      out.notProven.push(item);
    } else {
      const others = new Map();
      for (const b of noticed) {
        for (const k of killers(b)) if (!removed.has(k) && !mine.has(k)) others.set(k, (others.get(k) ?? 0) + 1);
      }
      item.alsoNoticedBy = [...others].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => nameOf.get(k));
      out.canGo.push(item);
    }
  }
  for (const list of [out.canGo, out.putBack, out.notProven]) list.sort(byPlace);

  const gone = new Set(out.canGo.flatMap((i) => i.tests.map((t) => `${t.file}\0${t.name}`)));
  out.emptiedFiles = [...new Set(tests.map((t) => t.file))]
    .filter((f) => tests.filter((t) => t.file === f).every((t) => gone.has(`${t.file}\0${t.name}`))).sort();
  const unnoticed = breaks.filter((b) => b.status === 'Survived' || b.status === 'NoCoverage');
  out.unnoticed = {
    count: unnoticed.length,
    top: unnoticed.sort(byPlace).slice(0, 10).map(({ file, line, from, to }) => ({ file, line, from, to })),
  };
  return out;
}

const change = (b) => `${b.file}:${b.line} ${b.from ? `"${b.from}" to "${b.to}"` : `"${b.to}"`}`;

function proof(i) {
  const reached = `reached by ${i.reached} ${i.reached === 1 ? 'break' : 'breaks'}`;
  if (!i.noticed) return `${reached}, notices nothing`;
  const by = i.alsoNoticedBy.length ? `, also noticed by ${i.alsoNoticedBy.join('; ')}` : '';
  const unsure = i.timedOut ? ` (${i.timedOut} timed out, so who caught ${i.timedOut === 1 ? 'it' : 'them'} is not known: check by hand)` : '';
  return `${reached}, noticed ${i.noticed}${by}${unsure}`;
}

function toText(r) {
  const at = (i) => `${i.file}:${i.line} ${i.title ?? i.tests?.[0].name ?? ''}`;
  const section = (title, items, line) => (items.length ? `\n${title}: ${items.length}\n${items.map(line).join('\n')}` : `\n${title}: 0`);
  return [
    section('Can go (proven)', r.canGo, (i) => `- ${at(i)} [${i.reason}]: ${proof(i)}`),
    section('Put back (the break test saved it)', r.putBack, (i) => `- ${at(i)}: the only catcher of ${change(i.break)}`),
    section('Not proven (no break reached it)', r.notProven, (i) => `- ${at(i)} [${i.reason}]`),
    section('Kept (locked file)', r.keep, (i) => `- ${at(i)}`),
    section('Not found in the report', r.notFound, (i) => `- ${at(i)}`),
    r.emptiedFiles.length ? `\nFiles where every test would go:\n${r.emptiedFiles.map((f) => `- ${f}`).join('\n')}` : '',
    `\nBreaks no test noticed: ${r.unnoticed.count}`,
    ...r.unnoticed.top.map((b) => `- ${change(b)}`),
  ].filter(Boolean).join('\n').trim();
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`cannot read ${file}: ${e.message}`); }
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      report: { type: 'string', multiple: true }, marks: { type: 'string' }, keep: { type: 'string' },
      out: { type: 'string' }, help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(HELP);
  if (!values.report || !values.marks) throw new Error('--report and --marks are needed (see --help)');
  const marks = readJson(values.marks);
  if (!Array.isArray(marks)) throw new Error('the marks file must hold a list');
  const result = judge({ reports: values.report.map(readJson), marks, keep: values.keep ? readJson(values.keep) : {} });
  console.log(toText(result));
  if (values.out) fs.writeFileSync(values.out, `${JSON.stringify(result, null, 2)}\n`);
}

module.exports = { judge, readReport, globToRegExp, toText };

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`verdict: ${e.message}`); process.exit(1); }
}
