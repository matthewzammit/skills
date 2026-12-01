#!/usr/bin/env node
/**
 * GitHub Actions for one window: every run, its jobs and steps, failures, flakes, billed minutes, the slowest job
 * chain, and holes (code on the main branch with no passing CI run). Reads only: it calls `gh api` and `git`.
 *
 *   node ci-runs.js --out ci.json                         last week, the repo in the working directory
 *   node ci-runs.js --from 2026-10-19 --to 2026-10-26 --out ci.json
 *   options: --repo owner/name  --branch main  --workflows "CI,Tests"  --config <file>  --no-fetch  --no-jobs
 *            --since-fix <ISO time>   split the successful-run median and p90 at a fix (else the config's pastFixes)
 *
 * The rules (references/checks-ci.md):
 * - Runs are fetched one day at a time (the runs API returns at most 1,000 per query), after a rate-limit check.
 * - Speed counts successful runs only: median, p90, and queue wait (job start minus job created).
 * - A flake is a run that went green on a later attempt, or a failed run on a commit whose later run of the same
 *   workflow passed.
 * - Billed minutes are an estimate: each job rounded up to a whole minute, times 2 on Windows and 10 on macOS,
 *   0 on self-hosted runners. Public repos pay nothing for standard runners.
 * - Holes: the main branch's first-parent commits are grouped by push (a push ends at a commit that has runs).
 *   A group that changed files CI watches is a hole when CI did not pass on it and no later successful CI run on the
 *   branch (in the window, or the first one after it) is on a commit that has the pushed tip as an ancestor.
 * - Stuck: a run still queued or in progress more than 6 hours after it was created, at the time of the audit.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs, windowFrom, loadConfig, run, repoRoot, median, p90, round, sum, ms, parseYaml, globToRegex, printElapsed, fixesFrom, fixSplits } = require('./common.js');

const RUN_FIELDS = '{id, name, path, event, head_branch, head_sha, status, conclusion, run_attempt, created_at, run_started_at, updated_at, display_title, html_url}';
const JOB_FIELDS = '{id, name, status, conclusion, created_at, started_at, completed_at, labels, run_attempt, steps: [.steps[]? | {name, conclusion, started_at, completed_at}]}';
// A word counts only at the start of a word (after a non-letter), so `tag` does not match inside "staging".
const NOT_CI = /(?<![a-z])(announce|release|deploy|publish|pages|label|stale|notify|slack|tag|dependabot|codeql|greet|welcome|triage)/i;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const STUCK_MS = 6 * 3600000;

/** Runs still queued or in progress more than 6 hours after they were created, at `now`. */
function stuckRuns(runs, now = Date.now()) {
  return runs.filter((r) => r.status && r.status !== 'completed' && now - ms(r.created_at) > STUCK_MS).map((r) => ({
    run: r.id, workflow: r.name, status: r.status, branch: r.head_branch, created_at: r.created_at,
    age_h: round((now - ms(r.created_at)) / 3600000, 1), url: r.html_url,
  }));
}

/** UTC dates (YYYY-MM-DD) that cover [start, end), plus `extraDays` after. */
function utcDays(win, extraDays = 0) {
  const out = [];
  const d = new Date(Date.UTC(win.start.getUTCFullYear(), win.start.getUTCMonth(), win.start.getUTCDate()));
  const stop = ms(win.endIso) + extraDays * 86400000;
  while (d.getTime() < stop) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const dur = (a, b) => (a && b ? (ms(b) - ms(a)) / 1000 : null);

/** Billing multiplier for a job's runner labels. */
function rateFor(labels = []) {
  const l = labels.join(' ').toLowerCase();
  if (/self-hosted/.test(l)) return 0;
  if (/macos|mac-/.test(l)) return 10;
  if (/windows/.test(l)) return 2;
  return 1;
}
function billedMinutes(job) {
  const s = dur(job.started_at, job.completed_at);
  if (!s || s <= 0 || job.conclusion === 'skipped') return 0;
  return Math.ceil(s / 60) * rateFor(job.labels);
}

/** Wall time of a run from its jobs: first job start to last job end. */
function runWall(jobs) {
  const ran = jobs.filter((j) => j.started_at && j.completed_at && j.conclusion !== 'skipped');
  if (!ran.length) return null;
  return (Math.max(...ran.map((j) => ms(j.completed_at))) - Math.min(...ran.map((j) => ms(j.started_at)))) / 1000;
}

/**
 * The longest chain of jobs in one run, read from timings: start at the job that ended last, then step back to
 * the job that ended closest before it started (within 2 minutes), and so on.
 */
function criticalPath(jobs) {
  const ran = jobs.filter((j) => j.started_at && j.completed_at && j.conclusion !== 'skipped');
  if (!ran.length) return [];
  let cur = ran.reduce((a, b) => (ms(b.completed_at) > ms(a.completed_at) ? b : a));
  const chain = [cur];
  for (;;) {
    const start = ms(cur.started_at);
    const before = ran.filter((j) => !chain.includes(j) && ms(j.completed_at) <= start + 5000 && start - ms(j.completed_at) < 120000);
    if (!before.length) break;
    cur = before.reduce((a, b) => (ms(b.completed_at) > ms(a.completed_at) ? b : a));
    chain.unshift(cur);
  }
  return chain.map((j) => j.name);
}

/**
 * A step that gets the machine ready rather than checking the code: checkout, toolchain setup, cache restore and
 * save, dependency install. Setup is the part of a job nobody looks at, and where a missed cache hides.
 */
const SETUP_STEP = /^(Set up job|Complete job|Post |Run actions\/(checkout|cache|setup-[\w-]+)\b|Run [\w.-]+\/[\w-]*setup[\w-]*@|Install\b)|\b(npm ci|npm install|pnpm install|yarn install|bun install|pip install|bundle install|pod install)\b/i;

/** Speed per workflow and job, from successful runs only. */
function summarizeJobs(runs) {
  const out = {};
  for (const r of runs) {
    if (r.conclusion !== 'success' || !r.jobs) continue;
    const w = out[r.name] || (out[r.name] = { runs: 0, walls: [], jobs: {}, chains: {} });
    w.runs++;
    const wall = runWall(r.jobs);
    if (wall != null) w.walls.push(wall);
    const chain = criticalPath(r.jobs).join(' > ');
    if (chain) w.chains[chain] = (w.chains[chain] || 0) + 1;
    for (const j of r.jobs) {
      if (j.conclusion !== 'success') continue;
      const e = w.jobs[j.name] || (w.jobs[j.name] = { n: 0, durs: [], queues: [], setups: [], steps: {} });
      e.n++;
      e.durs.push(dur(j.started_at, j.completed_at));
      const q = dur(j.created_at, j.started_at);
      if (q != null && q >= 0) e.queues.push(q);
      const named = {};
      let setup = 0;
      for (const st of j.steps || []) {
        // Two steps can share a name (two cache restores); number the second so their times stay apart.
        named[st.name] = (named[st.name] || 0) + 1;
        const key = named[st.name] > 1 ? `${st.name} #${named[st.name]}` : st.name;
        if (st.conclusion !== 'success') continue;
        const d = dur(st.started_at, st.completed_at);
        if (d == null) continue;
        (e.steps[key] || (e.steps[key] = [])).push(d);
        if (SETUP_STEP.test(st.name)) setup += d;
      }
      if ((j.steps || []).length) e.setups.push(setup);
    }
  }
  const result = {};
  for (const [name, w] of Object.entries(out)) {
    result[name] = {
      successful_runs: w.runs,
      wall_median_s: median(w.walls),
      wall_p90_s: p90(w.walls),
      longest_chain: Object.entries(w.chains).sort((a, b) => b[1] - a[1])[0]?.[0] || null,
      jobs: Object.fromEntries(Object.entries(w.jobs).map(([jn, e]) => [jn, {
        n: e.n, median_s: median(e.durs), p90_s: p90(e.durs), max_s: round(Math.max(...e.durs), 1), queue_median_s: median(e.queues),
        setup_median_s: median(e.setups), setup_p90_s: p90(e.setups),
        steps: Object.fromEntries(Object.entries(e.steps).map(([sn, xs]) => [sn, { n: xs.length, median_s: median(xs), p90_s: p90(xs) }])
          .sort((a, b) => b[1].median_s - a[1].median_s).slice(0, 8)),
      }])),
    };
  }
  return result;
}

/**
 * Flakes: a run that passed on attempt 2 or later after a failed attempt, or a failed run whose commit later passed
 * in the same workflow. `priorConclusions` maps run id to the previous attempt's conclusion.
 */
function findFlakes(runs, priorConclusions = {}) {
  const flakes = [];
  for (const r of runs) {
    if (r.run_attempt > 1 && r.conclusion === 'success' && FAILED.has(priorConclusions[r.id])) {
      flakes.push({ kind: 'rerun', workflow: r.name, sha: r.head_sha.slice(0, 8), run: r.id, attempt: r.run_attempt, branch: r.head_branch });
    }
  }
  const bySha = new Map();
  for (const r of runs) {
    const k = `${r.name}\u0000${r.head_sha}`;
    if (!bySha.has(k)) bySha.set(k, []);
    bySha.get(k).push(r);
  }
  for (const rs of bySha.values()) {
    rs.sort((a, b) => ms(a.created_at) - ms(b.created_at));
    const failed = rs.find((r) => FAILED.has(r.conclusion));
    const passedLater = failed && rs.find((r) => r.conclusion === 'success' && ms(r.created_at) > ms(failed.created_at));
    if (passedLater) flakes.push({ kind: 'new run', workflow: failed.name, sha: failed.head_sha.slice(0, 8), run: failed.id, passed_run: passedLater.id, branch: failed.head_branch });
  }
  return flakes;
}

/** Path filters of a workflow's push trigger: { paths: [RegExp] | null, ignore: [RegExp] | null, branches }. */
function pushFilters(yamlText) {
  const doc = parseYaml(yamlText);
  const on = doc.on ?? doc.true ?? null;
  if (on === null || typeof on === 'string' || Array.isArray(on)) return { triggers: [].concat(on || []), paths: null, ignore: null };
  const push = on.push;
  const toRe = (xs) => (Array.isArray(xs) ? xs.map((g) => ({ neg: String(g).startsWith('!'), re: globToRegex(String(g).replace(/^!/, '')) })) : null);
  return {
    triggers: Object.keys(on),
    branches: push && push.branches ? [].concat(push.branches) : null,
    paths: push && push.paths ? toRe(push.paths) : null,
    ignore: push && push['paths-ignore'] ? toRe(push['paths-ignore']) : null,
  };
}

/** Would this file trigger the workflow? GitHub reads `paths` patterns in order; a later `!pattern` excludes. */
function fileTriggers(file, f) {
  if (!f) return true;
  if (f.paths) {
    let hit = false;
    for (const p of f.paths) if (p.re.test(file)) hit = !p.neg;
    return hit;
  }
  if (f.ignore) {
    let ignored = false;
    for (const p of f.ignore) if (p.re.test(file)) ignored = !p.neg;
    return !ignored;
  }
  return true;
}

/** The CI status of a commit from its runs of the CI workflows. */
function statusOf(runs) {
  if (!runs.length) return 'no_run';
  if (runs.some((r) => r.conclusion === 'success')) return 'passed';
  if (runs.every((r) => r.conclusion === 'skipped')) return 'skipped';
  if (runs.some((r) => r.status !== 'completed')) return 'running';
  const latest = runs.filter((r) => r.conclusion !== 'skipped').sort((a, b) => ms(b.created_at) - ms(a.created_at))[0];
  return latest.conclusion;
}

/**
 * Group first-parent commits (oldest first) by push and decide which groups are holes.
 * commits: [{ sha, date, subject, files: [..] }]; runs: push runs on the branch (every workflow);
 * ciNames: the workflows that check code; filters: { [workflow name]: pushFilters result };
 * pushes: Map of pushed tip sha to push time, from GitHub's activity API. Without it, a push is guessed as a commit
 * that has runs, which hides pushes no workflow ran on (a docs-only push, or code CI never saw).
 * isAncestor(tip, sha): is `tip` an ancestor of `sha` (`git merge-base --is-ancestor`). Without it, order in `commits`
 * decides, and a commit outside them is not a descendant.
 * Runs on other events count too: a merge queue run (`merge_group`) on the pushed tip, and a pull request run on the
 * tip itself or on the tip's second parent (the pull request head a merge commit brings in). secondParent(sha) gives
 * that parent, or null. When CI runs only on pull requests (no push or merge queue run of a CI workflow), a squash
 * merge cannot be matched to its run, so holes are not measured: `hole` stays false and `hole_unknown` is true.
 */
function findHoles(commits, runs, ciNames, filters = {}, pushes = null, isAncestor = null, secondParent = null) {
  const order = new Map(commits.map((c, i) => [c.sha, i]));
  const descends = isAncestor || ((tip, sha) => order.has(tip) && order.has(sha) && order.get(tip) <= order.get(sha));
  const pushRuns = runs.filter((r) => r.event === 'push');
  const queueRuns = runs.filter((r) => r.event === 'merge_group');
  const prRuns = runs.filter((r) => r.event === 'pull_request' && ciNames.includes(r.name));
  const prOnly = ciTrigger(runs, ciNames) === 'pull_request';
  const tips = pushes ? new Set(pushes.keys()) : new Set(pushRuns.map((r) => r.head_sha));
  const groups = [];
  let cur = [];
  for (const c of commits) {
    cur.push(c);
    if (tips.has(c.sha)) { groups.push({ commits: cur, tip: c.sha }); cur = []; }
  }
  if (cur.length) groups.push({ commits: cur, tip: cur[cur.length - 1].sha, unpushed_run: true });
  for (const g of groups) {
    const ciRuns = [...pushRuns, ...queueRuns].filter((r) => r.head_sha === g.tip && ciNames.includes(r.name));
    if (prRuns.length && !ciRuns.some((r) => r.conclusion === 'success')) {
      const heads = new Set([g.tip]);
      const p2 = secondParent ? secondParent(g.tip) : null;
      if (p2) heads.add(p2);
      ciRuns.push(...prRuns.filter((r) => heads.has(r.head_sha)));
    }
    // No CI workflow at all: every push is unchecked.
    g.status = ciNames.length ? statusOf(ciRuns) : 'no_ci';
    const files = [...new Set(g.commits.flatMap((c) => c.files || []))];
    const watched = ciNames.length ? files.filter((f) => ciNames.some((n) => fileTriggers(f, filters[n]))) : files;
    g.files = files.length;
    g.watched_files = watched.length;
    g.watched_sample = watched.slice(0, 5);
    g.pushed_at = (pushes && pushes.get(g.tip)) || (pushRuns.filter((r) => r.head_sha === g.tip).sort((a, b) => ms(a.created_at) - ms(b.created_at))[0] || {}).created_at || g.commits[g.commits.length - 1].date;
    g.runs = ciRuns.map((r) => ({ id: r.id, workflow: r.name, conclusion: r.conclusion || r.status }));
  }
  // The successful CI runs that can cover a push: those in the window, and the first one after it.
  const greens = [...pushRuns, ...queueRuns].filter((r) => ciNames.includes(r.name) && r.conclusion === 'success').sort((a, b) => ms(a.created_at) - ms(b.created_at));
  const inWin = greens.filter((r) => r.in_window !== false);
  const lastIn = inWin.length ? ms(inWin[inWin.length - 1].created_at) : -Infinity;
  const firstAfter = greens.find((r) => r.in_window === false && ms(r.created_at) > lastIn);
  const coverers = firstAfter ? [...inWin, firstAfter] : inWin;
  for (const g of groups) {
    g.hole = false;
    // A skip is the workflow's own `if:` choosing not to check; it is listed apart, and the agent reads the condition.
    if (['passed', 'running', 'skipped'].includes(g.status) || g.watched_files === 0) continue;
    if (prOnly) { g.hole_unknown = true; continue; }
    // Covered when a later successful CI run checked a commit that contains this push; a cancelled or red run does not.
    const cover = coverers.find((r) => ms(r.created_at) > ms(g.pushed_at) && r.head_sha !== g.tip && descends(g.tip, r.head_sha));
    if (cover) {
      g.covered_by = cover.head_sha.slice(0, 8);
      g.covered_after_min = Math.round((ms(cover.created_at) - ms(g.pushed_at)) / 60000);
    } else g.hole = true;
  }
  return groups.map((g) => ({
    tip: g.tip.slice(0, 8), commits: g.commits.length, first: g.commits[0].subject.slice(0, 70), pushed_at: g.pushed_at,
    status: g.status, files: g.files, watched_files: g.watched_files, watched_sample: g.watched_sample,
    hole: g.hole, covered_by: g.covered_by || null, covered_after_min: g.covered_after_min ?? null, unpushed_run: Boolean(g.unpushed_run), runs: g.runs,
    ...(g.hole_unknown ? { hole_unknown: true } : {}),
  }));
}

/**
 * Which event the CI workflows run on for the main branch: 'push' when any CI run is a push, else 'merge_group' (a
 * merge queue), else 'pull_request', else 'none'.
 */
function ciTrigger(runs, ciNames) {
  const ci = runs.filter((r) => ciNames.includes(r.name));
  for (const e of ['push', 'merge_group', 'pull_request']) if (ci.some((r) => r.event === e)) return e;
  return 'none';
}

/** Pick the workflows that check code: the config's list, or every workflow that ran on a push to the branch
 * except the ones whose name says they announce, release or deploy. With none, the workflows that ran in a merge
 * queue or on pull requests (CI that never runs on the branch itself), leaving out review bots too. */
function pickCiWorkflows(runs, branch, given) {
  if (given && given.length) return given;
  const pick = (rs) => [...new Set(rs.map((r) => r.name))].filter((n) => !NOT_CI.test(n));
  const onPush = pick(runs.filter((r) => r.event === 'push' && r.head_branch === branch));
  if (onPush.length) return onPush;
  return pick(runs.filter((r) => ['merge_group', 'pull_request'].includes(r.event))).filter((n) => !REVIEW_BOT.test(n));
}

/** Billed and wasted (failed or cancelled) minutes per workflow name, for runs whose jobs were fetched. */
function billedByWorkflow(runs) {
  const out = {};
  for (const r of runs.filter((x) => x.jobs)) {
    const w = out[r.name] || (out[r.name] = { billed: 0, wasted: 0 });
    const m = sum(r.jobs.map(billedMinutes));
    w.billed += m;
    if (r.conclusion === 'cancelled' || FAILED.has(r.conclusion)) w.wasted += m;
  }
  return out;
}

function summarize(runs, win, ciNames, holes, flakes, fixes = [], now = Date.now()) {
  const inWin = runs.filter((r) => r.in_window);
  const ci = inWin.filter((r) => ciNames.includes(r.name));
  const ciOk = ci.filter((r) => r.conclusion === 'success' && r.jobs);
  const walls = ciOk.map((r) => runWall(r.jobs)).filter((x) => x != null);
  const queues = ciOk.flatMap((r) => r.jobs.filter((j) => j.conclusion === 'success').map((j) => dur(j.created_at, j.started_at))).filter((x) => x != null && x >= 0);
  const withJobs = inWin.filter((r) => r.jobs);
  const billed = sum(withJobs.flatMap((r) => r.jobs.map(billedMinutes)));
  const wasted = sum(withJobs.filter((r) => r.conclusion === 'cancelled' || FAILED.has(r.conclusion)).flatMap((r) => r.jobs.map(billedMinutes)));
  const by = (k) => inWin.reduce((a, r) => { const v = r[k] || r.status; a[v] = (a[v] || 0) + 1; return a; }, {});
  return {
    runs: inWin.length,
    ci_workflows: ciNames,
    ci_runs: ci.length,
    by_conclusion: by('conclusion'),
    by_workflow: inWin.reduce((a, r) => { a[r.name] = (a[r.name] || 0) + 1; return a; }, {}),
    failed: inWin.filter((r) => FAILED.has(r.conclusion)).length,
    cancelled: inWin.filter((r) => r.conclusion === 'cancelled').length,
    flaky: new Set(flakes.map((f) => `${f.workflow}:${f.sha}`)).size,
    // null when CI runs only on pull requests and some pushes could not be matched to a run: not measured, not zero.
    holes: holes.some((h) => h.hole_unknown) ? null : holes.filter((h) => h.hole).length,
    skipped_pushes: holes.filter((h) => h.status === 'skipped' && h.watched_files > 0).length,
    main_commits: holes.reduce((a, g) => a + g.commits, 0),
    pushes: holes.length,
    pushes_no_run_filtered: holes.filter((h) => h.status === 'no_run' && h.watched_files === 0).length,
    run_median_s: median(walls),
    run_p90_s: p90(walls),
    fix_splits: fixSplits(ciOk.map((r) => ({ created_at: r.created_at, wall_s: runWall(r.jobs) })), fixes, { start_utc: win.startIso, end_utc: win.endIso }),
    stuck_queued: stuckRuns(inWin, now).length,
    queue_median_s: median(queues),
    billed_min: billed,
    billed_wasted_min: wasted,
    billed_by_workflow: billedByWorkflow(withJobs),
    jobs_fetched: withJobs.length,
  };
}

/**
 * Time from opening to merging for the pull requests merged inside the window: { merged, median_min, p90_min,
 * slowest: [{ number, minutes }] (top 3) }, or null when none merged (a repo that pushes straight to main).
 * Draft time is not removed: createdAt is when the PR was opened, even as a draft (taking it out needs the
 * timeline API, one call per PR).
 */
function prCycle(prs, win) {
  const inWin = (prs || []).filter((p) => p.mergedAt && p.createdAt && p.mergedAt >= win.startIso && p.mergedAt < win.endIso);
  if (!inWin.length) return null;
  const mins = inWin.map((p) => ({ number: p.number, minutes: round((ms(p.mergedAt) - ms(p.createdAt)) / 60000, 1) }));
  const all = mins.map((m) => m.minutes);
  return {
    merged: inWin.length,
    median_min: median(all),
    p90_min: p90(all),
    slowest: [...mins].sort((a, b) => b.minutes - a.minutes).slice(0, 3),
  };
}

/** Merged pull requests for the window from gh, or null with the reason. Never throws. */
function fetchPrCycle(gh, repo, win) {
  try {
    const prs = JSON.parse(gh(['pr', 'list', '--repo', repo, '--state', 'merged', '--search', `merged:${win.from}..${win.to}`,
      '--json', 'number,createdAt,mergedAt,isDraft,author', '--limit', '1000']));
    return { value: prCycle(prs, win), error: null };
  } catch (e) { return { value: null, error: String(e.message || e).split('\n')[0].slice(0, 120) }; }
}

const REVIEW_BOT = /review|claude|coderabbit|copilot|codex|gemini|ai[-_ ]?review/i;

/**
 * Workflows that look like automated review: the workflow's name or file path matches a review-bot word and the run
 * came from a pull request event. prs counts distinct head branches; billed_min is null when no run has its jobs loaded.
 */
function reviewBots(runs) {
  const by = new Map();
  for (const r of runs) {
    if (!['pull_request', 'pull_request_target'].includes(r.event) || !REVIEW_BOT.test(`${r.name || ''} ${r.path || ''}`)) continue;
    if (!by.has(r.name)) by.set(r.name, []);
    by.get(r.name).push(r);
  }
  return [...by.entries()].map(([workflow, rs]) => {
    const perPr = {};
    for (const r of rs) perPr[r.head_branch] = (perPr[r.head_branch] || 0) + 1;
    const withJobs = rs.filter((r) => r.jobs);
    return {
      workflow, runs: rs.length, prs: Object.keys(perPr).length, runs_per_pr_median: median(Object.values(perPr)),
      billed_min: withJobs.length ? sum(withJobs.flatMap((r) => r.jobs.map(billedMinutes))) : null,
    };
  }).sort((a, b) => b.runs - a.runs);
}

const inWinRuns = (runs) => runs.filter((r) => r.in_window !== false);

function ghJsonLines(text) {
  return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

/** Everything that talks to gh and git, injectable for tests. */
/** Pushes to the branch in the window (tip sha to time), or null when the activity API is not available. */
function fetchPushes(gh, repo, branch, win) {
  const age = (Date.now() - ms(win.startIso)) / 86400000;
  const period = age <= 1 ? 'day' : age <= 7 ? 'week' : age <= 31 ? 'month' : age <= 92 ? 'quarter' : 'year';
  try {
    const list = ghJsonLines(gh(['api', '--paginate', '-X', 'GET', `repos/${repo}/activity`, '-f', `ref=refs/heads/${branch}`,
      '-f', `time_period=${period}`, '-f', 'per_page=100', '--jq', '.[] | {after, timestamp, activity_type}']));
    const kinds = new Set(['push', 'force_push', 'pr_merge', 'merge_queue_merge']);
    return new Map(list.filter((a) => kinds.has(a.activity_type) && a.timestamp >= win.startIso && a.timestamp < win.endIso)
      .map((a) => [a.after, a.timestamp]));
  } catch { return null; }
}

function collect({ repo, branch, win, gh, git, workflowsGiven, withJobs = true, fixes = [], now = Date.now(), log = () => {} }) {
  const rate = JSON.parse(gh(['api', 'rate_limit', '--jq', '.resources.core']));
  const days = utcDays(win, 1);
  if (rate.remaining < days.length + 50) {
    throw new Error(`GitHub API rate limit too low: ${rate.remaining} left, resets ${new Date(rate.reset * 1000).toISOString()}`);
  }
  const runs = [];
  const seen = new Set();
  for (const day of days) {
    const list = ghJsonLines(gh(['api', '--paginate', '-X', 'GET', `repos/${repo}/actions/runs`, '-f', `created=${day}`, '-f', 'per_page=100', '--jq', `.workflow_runs[] | ${RUN_FIELDS}`]));
    if (list.length >= 1000) log(`warning: ${day} has 1,000 runs or more; the API stops at 1,000, so some are missing`);
    for (const r of list) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      r.in_window = r.created_at >= win.startIso && r.created_at < win.endIso;
      runs.push(r);
    }
  }
  const ciNames = pickCiWorkflows(runs.filter((r) => r.in_window), branch, workflowsGiven);
  const needJobs = runs.filter((r) => r.in_window && r.status === 'completed' && r.conclusion !== 'skipped');
  const after = JSON.parse(gh(['api', 'rate_limit', '--jq', '.resources.core']));
  if (withJobs && after.remaining < needJobs.length + 50) {
    log(`warning: only ${after.remaining} API calls left, so jobs are not fetched (need ${needJobs.length})`);
    withJobs = false;
  }
  if (withJobs) {
    for (const r of needJobs) {
      r.jobs = ghJsonLines(gh(['api', '--paginate', `repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`, '--jq', `.jobs[] | ${JOB_FIELDS}`]));
    }
  }
  const prior = {};
  for (const r of runs.filter((x) => x.in_window && x.run_attempt > 1)) {
    try { prior[r.id] = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${r.id}/attempts/${r.run_attempt - 1}`, '--jq', '.conclusion'])); } catch { /* attempt gone */ }
  }
  const flakes = findFlakes(runs.filter((r) => r.in_window), prior);

  // Holes need the branch's history and the CI workflows' path filters.
  const log1 = git(['log', '--first-parent', '--reverse', '--format=%H%x09%cI%x09%s', `origin/${branch}`, `--since=${win.startIso}`, `--until=${win.endIso}`]);
  const commits = log1.split('\n').filter(Boolean).map((l) => {
    const [sha, date, ...rest] = l.split('\t');
    let files = [];
    try { files = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '--diff-merges=first-parent', sha]).split('\n').filter(Boolean); } catch { /* root commit */ }
    return { sha, date, subject: rest.join('\t'), files };
  });
  const filters = {};
  for (const name of ciNames) {
    const r = runs.find((x) => x.name === name && x.path);
    if (!r) continue;
    try { filters[name] = pushFilters(git(['show', `origin/${branch}:${r.path}`])); } catch { /* workflow file moved */ }
  }
  // Runs on the branch, plus merge queue and pull request runs, which can check a pushed tip on another ref.
  const branchRuns = runs.filter((r) => r.head_branch === branch || r.event === 'merge_group' || r.event === 'pull_request');
  const pushList = fetchPushes(gh, repo, branch, win);
  if (!pushList) log('warning: the activity API gave no pushes, so pushes are guessed from runs (docs-only pushes are hidden)');
  const known = new Map();
  const isAncestor = (tip, sha) => {
    const k = `${tip} ${sha}`;
    if (!known.has(k)) {
      let yes = false;
      try { git(['merge-base', '--is-ancestor', tip, sha]); yes = true; } catch { /* not an ancestor, or the commit is unknown */ }
      known.set(k, yes);
    }
    return known.get(k);
  };
  const secondParent = (sha) => {
    try { return git(['rev-parse', '--verify', '--quiet', `${sha}^2`]).trim() || null; } catch { return null; }
  };
  const holes = findHoles(commits, branchRuns, ciNames, filters, pushList, isAncestor, secondParent);

  const inWin = runs.filter((r) => r.in_window);
  const failures = inWin.filter((r) => FAILED.has(r.conclusion)).map((r) => ({
    run: r.id, workflow: r.name, branch: r.head_branch, sha: r.head_sha.slice(0, 8), event: r.event, at: r.created_at, attempt: r.run_attempt,
    title: (r.display_title || '').slice(0, 80), url: r.html_url,
    failed_jobs: (r.jobs || []).filter((j) => FAILED.has(j.conclusion)).map((j) => ({
      job: j.name, step: ((j.steps || []).find((s) => FAILED.has(s.conclusion)) || {}).name || null,
      s: round(dur(j.started_at, j.completed_at), 0),
    })),
  }));
  const cancelled = inWin.filter((r) => r.conclusion === 'cancelled').map((r) => {
    const next = inWin.find((x) => x.name === r.name && x.head_branch === r.head_branch && ms(x.created_at) > ms(r.created_at) && ms(x.created_at) - ms(r.created_at) < 600000);
    return { run: r.id, workflow: r.name, branch: r.head_branch, sha: r.head_sha.slice(0, 8), at: r.created_at, superseded_by: next ? next.id : null, billed_min: sum((r.jobs || []).map(billedMinutes)) };
  });
  const pr = fetchPrCycle(gh, repo, win);
  const pushes = holes.filter((g) => !g.unpushed_run).length;
  const filterUse = Object.fromEntries(Object.entries(filters).filter(([, f]) => f.paths || f.ignore).map(([n]) => {
    const ran = holes.filter((g) => g.runs.some((x) => x.workflow === n)).length;
    return [n, { pushes, ran, share: pushes ? round(ran / pushes, 2) : null }];
  }));
  return {
    repo, branch, window: { from: win.from, to: win.to, start_utc: win.startIso, end_utc: win.endIso },
    rate_limit: { before: rate.remaining, after: JSON.parse(gh(['api', 'rate_limit', '--jq', '.resources.core'])).remaining },
    summary: { ...summarize(runs, win, ciNames, holes, flakes, fixes, now), pushes_from: pushList ? 'activity API' : 'runs (guessed)', ci_trigger: ciTrigger(inWinRuns(runs), ciNames) },
    speed: summarizeJobs(inWin),
    pr_cycle: pr.value, pr_cycle_error: pr.error, review_bots: reviewBots(inWin),
    failures, cancelled, flakes, holes, stuck_runs: stuckRuns(inWin, now), path_filter_use: filterUse,
    long_jobs: inWin.flatMap((r) => (r.jobs || []).map((j) => ({ run: r.id, workflow: r.name, job: j.name, conclusion: j.conclusion, s: dur(j.started_at, j.completed_at) })))
      .filter((j) => j.s != null).sort((a, b) => b.s - a.s).slice(0, 10),
    runs: inWin.map(({ jobs, ...r }) => ({ ...r, wall_s: jobs ? runWall(jobs) : null, billed_min: jobs ? sum(jobs.map(billedMinutes)) : null })),
  };
}

function text(out) {
  const s = out.summary;
  const lines = [
    `# CI ${out.repo} ${out.window.from} to ${out.window.to} (end exclusive), branch ${out.branch}`,
    `runs ${s.runs} (CI workflows ${s.ci_workflows.join(', ') || 'none found'}: ${s.ci_runs}); by conclusion ${JSON.stringify(s.by_conclusion)}`,
    `by workflow ${JSON.stringify(s.by_workflow)}`,
    ...(s.ci_workflows.length ? [] : [`NO CI: no workflow that checks code ran on ${out.branch} in the window, so every push is unchecked (${s.main_commits} commits). Check that the workflow files are pushed and that Actions is on.`]),
    ...(s.ci_trigger === 'pull_request' ? [s.holes == null
      ? 'CI runs on pull requests only; holes not measured (a push counts as checked only when a pull request run was on its tip or on the head its merge commit brings in, and some were not).'
      : 'CI runs on pull requests only; every push matched a pull request run on its tip or on the head its merge commit brings in.'] : []),
    ...(s.ci_trigger === 'merge_group' ? ['CI runs in a merge queue, not on pushes; a merge queue run on the pushed commit counts as its check.'] : []),
    `failed ${s.failed}, cancelled ${s.cancelled}, flaky ${s.flaky}, holes ${s.holes ?? 'not measured'}, skipped by the workflow's own condition ${s.skipped_pushes} (${s.main_commits} commits on ${out.branch} in ${s.pushes} pushes, from the ${s.pushes_from}; ${s.pushes_no_run_filtered} changed only paths CI ignores)`,
    `CI run wall (successful): median ${s.run_median_s} s, p90 ${s.run_p90_s} s; queue median ${s.queue_median_s} s`,
    ...(s.fix_splits || []).map((f) => `  around fix ${f.name} (${f.at}): before median ${f.before.median_s} s, p90 ${f.before.p90_s} s (${f.before.n} runs); after median ${f.after.median_s} s, p90 ${f.after.p90_s} s (${f.after.n} runs)`),
    `stuck (queued or in progress over 6 h): ${s.stuck_queued}${(out.stuck_runs || []).length ? `, runs ${out.stuck_runs.map((r) => r.run).join(', ')}` : ''}`,
    `billed minutes (estimate) ${s.billed_min}, of which failed or cancelled ${s.billed_wasted_min}; jobs fetched for ${s.jobs_fetched} runs`,
    `billed by workflow: ${JSON.stringify(s.billed_by_workflow || {})}`,
    `rate limit ${out.rate_limit.before} -> ${out.rate_limit.after}`,
    ...(out.pr_cycle_error ? [`PR cycle: not checked (${out.pr_cycle_error})`]
      : out.pr_cycle ? [`PR cycle (open to merge): ${out.pr_cycle.merged} merged, median ${out.pr_cycle.median_min} min, p90 ${out.pr_cycle.p90_min} min (draft time included)`]
        : ['PR cycle: no merged pull requests in the window']),
    ...(out.review_bots || []).map((b) => `review workflow ${b.workflow}: ${b.runs} runs on ${b.prs} PRs (median ${b.runs_per_pr_median} per PR), ${b.billed_min == null ? '?' : b.billed_min} billed min`),
    '', 'failures:', ...out.failures.map((f) => `  ${JSON.stringify(f)}`),
    'cancelled:', ...out.cancelled.map((f) => `  ${JSON.stringify(f)}`),
    'stuck:', ...(out.stuck_runs || []).map((f) => `  ${JSON.stringify(f)}`),
    'flakes:', ...out.flakes.map((f) => `  ${JSON.stringify(f)}`),
    'pushes to the main branch (not passed; pushes that changed only ignored paths left out):', ...out.holes.filter((g) => g.status !== 'passed' && g.watched_files > 0).map((g) => `  ${JSON.stringify(g)}`),
    'path filters (share of pushes the workflow ran on):', ...Object.entries(out.path_filter_use).map(([n, v]) => `  ${n} ${JSON.stringify(v)}`),
    'speed:', ...Object.entries(out.speed).map(([n, v]) => `  ${n} ${JSON.stringify(v)}`),
    'longest jobs:', ...out.long_jobs.map((j) => `  ${JSON.stringify(j)}`),
  ];
  return lines.join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) throw new Error('give --out <ci.json>');
  const win = windowFrom(args);
  const config = loadConfig(args);
  const root = repoRoot() || process.cwd();
  const gh = (a) => run('gh', a, { cwd: root });
  const git = (a) => run('git', a, { cwd: root });
  const repo = args.repo || config.repo || JSON.parse(gh(['repo', 'view', '--json', 'nameWithOwner'])).nameWithOwner;
  const branch = args.branch || config.mainBranch || 'main';
  if (!args['no-fetch']) {
    try { git(['fetch', '--quiet', 'origin', branch]); } catch (e) { console.error(`git fetch failed, using the local origin/${branch}: ${e.message.split('\n')[0]}`); }
  }
  const workflowsGiven = args.workflows ? String(args.workflows).split(',').map((s) => s.trim()) : (config.ci && config.ci.workflows) || null;
  const out = collect({ repo, branch, win, gh, git, workflowsGiven, withJobs: !args['no-jobs'], fixes: fixesFrom(args, config), log: (m) => console.error(m) });
  fs.writeFileSync(path.resolve(String(args.out)), JSON.stringify(out, null, 1));
  console.log(text(out));
}

if (require.main === module) {
  try { main(); printElapsed(); } catch (e) { console.error(e.message); printElapsed(); process.exit(1); }
}

module.exports = { ciTrigger, billedByWorkflow, stuckRuns, text, SETUP_STEP, fetchPushes, utcDays, rateFor, billedMinutes, runWall, criticalPath, summarizeJobs, findFlakes, pushFilters, fileTriggers, statusOf, findHoles, pickCiWorkflows, summarize, collect, prCycle, fetchPrCycle, reviewBots };
