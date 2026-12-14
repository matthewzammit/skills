# CI checks (GitHub Actions)

Inputs: `ci.txt` / `ci.json` (ci-runs.js) and `checks.txt` (repo-checks.js). Every finding names its run ids or
file lines, says **measured** or **estimated**, and gives minutes lost per week. People-minutes (someone waited or
re-ran) rank above runner-minutes (only money).

## Rules a speed fix never breaks

Check every proposed speed fix against these before it goes in the report. A fix that breaks one is dropped.

- **It never hides a failure.** No retries, no longer timeouts, no skipped or quarantined tests to make a run
  faster or greener. A check that needs a retry has a bug; the fix is to find it.
- **It never checks less.** Lint rules, required checks and coverage bars stay or grow. A faster tool that misses
  what the old one caught is not faster, it checks less.
- **The full suite still runs before code reaches the main branch** (on the main branch, in a merge queue, or in
  the gate). Selection only makes earlier feedback faster.

## Reliability

1. **No CI at all:** `NO CI` in ci.txt (no workflow that checks code ran on the main branch), or a workflow file
   under `NOT ON origin/<branch>` in checks.txt (committed but never pushed, so GitHub has never run it). Either
   means every push is unchecked; it outranks everything else.
2. **Holes** (top priority, always fix): a push to the main branch that changed files CI watches and never got a
   passing run (`holes` in ci.json, `hole: true`). Pushes come from GitHub's activity API; when ci.txt says
   "from the runs (guessed)", a push no workflow ran on is folded into the next one, so say holes may be missed. Say what reached the branch unchecked and for how long. A push
   is not a hole when a later successful CI run on the branch (in the window, or the first one after it) checked a
   commit that contains it (`git merge-base --is-ancestor`): `covered_by` names that commit and `covered_after_min`
   says how long the code waited. A long wait (overnight) is worth a line, not a hole. A merge queue run on the
   pushed commit, or a pull request run on it or on the head its merge commit brings in, also counts. When CI runs
   only on pull requests, a squash merge cannot be matched to its run: ci.txt says "holes not measured" and
   `hole_unknown: true` marks those pushes. Report holes as not measured, not as zero.
3. **Skipped by the workflow's own condition** (`status: skipped`): read the job's `if:`. Fine when it only skips
   commits that need no check (a version stamp right after a checked merge); a hole when it can skip real code.
4. **Failures:** for each failed run, the cause from `gh run view <id> --log-failed` (the failed step is in
   ci.json). Sort them: a real catch (the code was wrong: working as intended), a flaky test, an environment problem
   (runner, network, cache, a service down), or a broken workflow. Only the last three are waste.
5. **Flakes:** a run that went green on a re-run, or a failed run whose commit later passed in the same workflow
   (`flakes`). Name the test or step when the log shows it.
6. **Cancelled runs:** superseded by a newer push on the same branch is by design; anything else needs a cause.
   Their billed minutes are waste.
7. **Failures that cannot block** (`checks.txt`): `continue-on-error: true`, `|| true` or `set +e` in a check's run
   line, a summary job with `if: always()` that never reads `needs.*.result` (it passes when the matrix fails).
   Each is a hole waiting to happen when the check is a required one.
8. **No `timeout-minutes`** on a job: a hung job runs for 6 hours. Suggest twice the longest run of that job
   (`long_jobs`, or the job's `max_s` in `speed`).
9. **Stuck runs** (`stuck_queued`, `stuck runs` in ci.txt): a run still queued or in progress more than 6 hours after
   it was created. It is usually a runner that never came (a self-hosted label, a concurrency group, a billing
   block). Name the run ids and cancel them, or find the runner.
10. **Billing:** month-to-date use when the account allows it:
   `gh api /users/<user>/settings/billing/usage` or `/organizations/<org>/settings/billing/usage` (needs admin;
   "not checked" otherwise). Flag a pace over the plan's free minutes, or any run blocked by billing.

## Speed

1. **The longest job chain** (`longest_chain` per workflow): the jobs a run waits on one after another. A speed-up
   counts only on that chain; a faster job beside it saves runner-minutes, not wall time.
2. **Run time from successful runs only:** median and p90 wall (`run_median_s`, `run_p90_s`), and per job and step
   (`speed`). Compare with last week's trend row. When a past fix landed inside the window, the median mixes runs
   from before and after it: read `fix_splits` (one line per fix in ci.txt, from `--since-fix <ISO time>` or the
   config's `pastFixes`) and judge the fix on its after numbers. Name the slowest steps and whether they grew (a test step grows
   with the test count; say how many tests).
3. **Queue wait** (`queue_median_s`): over a minute means runners are short (self-hosted, concurrency limits, or a
   busy org).
4. **Billed minutes** (`billed_min`, estimated): each job is rounded up to a whole minute, times 2 on Windows and
   10 on macOS. A job just over a minute bills 2: show how many runs sit just over a boundary and what would bring
   them under. `billed_wasted_min` is failed and cancelled runs.
5. **Path filters** (`path_filter_use`): a workflow with a path filter that still ran on 80% or more of pushes filters
   almost nothing (only meaningful when pushes come from the activity API).
   Steps that share a name in one job are numbered (`#2`) in `speed`. Missing filters: a docs-only push that ran the full suite.
6. **Cache:** a warm run that took as long as a cold one (dependency install or lint step at its cold time) means
   a cache was missed or rejected; look at the step's log for the restore line. Each step in `speed` has `n`, the
   runs it ran in: an install step guarded by a cache hit should run about as often as the lockfile changed. Far
   more means the cache misses. On pull requests GitHub reads only the branch's own caches and the default
   branch's, so a cache that is never saved on the default branch leaves every PR cold.
   Two traps that keep a restored cache cold. A transform cache (Jest's `/tmp/jest_*`) must never be pruned by file
   age: Jest writes a file only on a miss, so an old file is often still in use (a 7-day delete threw away 7,500 of
   37,300 files in use, and the test step doubled). Cap its size and drop it whole instead, and check the cap right after the restore, before the tests: a drop after the tests leaves the cache path empty, so nothing is saved and every later run restores the same oversize cache (the test step doubled for three weeks; the sign is a cache key that never changes across runs). And ESLint hashes
   `process.version` into every cache entry, so a new Node patch on the runner image re-lints everything (2 s to
   64 s): pin Node to an exact version (`24.22.2` in `.nvmrc`, not `24`) and move it on purpose.
7. **Setup against checks** (`setup_median_s` per job: checkout, toolchain, cache restore and save, install):
   setup is the part nobody reads, and agents retry past it. Over a third of a warm job's time is worth a look.
8. **Workers against cores:** a test runner set to a share of the cores (Jest `maxWorkers: '50%'`) gets one worker
   on a 2-vCPU runner (GitHub's standard runner for a private repo), so every test file runs one after another. A
   setting chosen for a laptop shared with other work often ends up on CI this way. Time 1, 2 and 3 workers on the
   real runner, taking turns on ONE machine, each twice (a throwaway workflow on a branch that loops over the
   settings). Never compare settings across jobs or runs: hosted runners differ by CPU model, and the same suite ran
   62 s on one and 106 s on another. Print the CPU model in every job (`grep -m1 'model name' /proc/cpuinfo` on a
   Linux runner, `sysctl -n machdep.cpu.brand_string` on a macOS runner) and compare main runs per CPU model. More workers than cores can win,
   because a worker spends part of each file waiting on module loading and the transform cache. Set the CI value
   apart (Jest: `maxWorkers: process.env.CI ? N : '50%'`) so the laptop keeps its own. It is free: the job is the
   same, only shorter. Two things to time in the same matrix: coverage off (often costs less than expected) and a
   different coverage provider (V8 coverage can be far slower than Babel's on code Babel already transforms). Watch
   for test timeouts after the change: more workers on few cores make each file slower.
9. **One test file holds the test step:** the slowest file's time against the step's time. Jest and Vitest print a
   time beside slow files (`PASS path (35.3 s)`, in `gh run view <id> --log`); pytest needs `--durations=20`;
   `go test -json` gives each package. A file that is most of the step is the first fix, before sharding or a
   bigger runner (see checks-local item 10).
10. **More jobs, or one?** Splitting lint, typecheck and tests into parallel jobs, or tests into shards, cuts wall
   time but repeats setup in each job, and each job is billed rounded up to a whole minute. Propose it only when
   people wait on CI (a required check on pull requests). When CI runs after the merge and nobody waits, keep one
   job, run the checks beside each other inside it or in the local gate, and save the minutes. When people do
   wait, fill shards by each file's recorded time (`--shard` in Jest and Vitest, `pytest-split` with its
   durations file), not by file count. When the small checks (format, lint, typecheck, a docs check) share one job,
   make it run all of them and list every failure at the end, not stop at the first: a person or an agent then
   fixes all of them in one round instead of one per push.
11. **Tests scoped to the change on pull requests:** the same rules as checks-local item 9 apply in CI. A pull
   request may run only the reached tests when the merge queue or the main branch runs everything.

12. **Skip a job before it starts** (`late_skips` in checks.txt): a job that checks out the code and installs
   dependencies, then decides at a step that the rest can skip, has already paid for the runner and its setup. Move
   the decision to the job's `if:` (an event, a branch, a label, an author), so no runner starts. When the decision
   needs the changed files, a small "decide" job with no install feeds the others through `needs` and outputs; the
   decide job costs one short runner, the skipped jobs cost nothing.
13. **Setup that repeats or fetches too much:**
   - `full_history_checkouts`: `fetch-depth: 0` downloads every version of every file. A job that needs history
     (a merge base, a changelog) usually works with `filter: blob:none`, which fetches history but file contents
     only when used. Check the job's diff still works, and that lazy fetches later in the job do not cost more.
   - Cache writers: only a trusted branch (the main branch, a merge queue) should save a cache that other jobs
     restore. A workflow on `pull_request_target`, or any run of untrusted code, that saves a cache can poison every
     later run. Restore-only (`actions/cache/restore`) for the rest.
   - Too many shards: each shard pays checkout, install and startup again. When a shard's setup (`setup_median_s`)
     is close to its test time, pack shards into fewer jobs; then balance them by recorded time so they finish
     together. Packing cuts repeated setup; balancing cuts the wait for the last job. Fewer is not always better.
   - Packages a small job does not need: once selection makes a job small, a job that still restores everything the
     whole suite needs spends most of its time on setup. Split shared archives by what each job uses.
14. **Automated review on every push** (`review_bots` in ci.json): an AI review workflow that runs again on every
   push to a pull request bills runner minutes and model time, and repeats its findings while the author is still
   editing. Several runs per pull request is the sign. Review the first push automatically and later pushes on
   request (a label, a comment, a "ready for review" event), or run the review locally before the push.
15. **Two clocks** (`pr_cycle` in ci.json): CI time is one step; the clock people feel is a pull request from open
   to merge (median and p90). Report both, side by side, never added. A fix that makes CI cheaper and pull requests
   slower (a smaller runner, fewer shards) is not a win; say which clock each fix moves. The PR clock includes
   draft time and review waits, so judge it as a trend, not as CI's fault. A repo that pushes straight to the main
   branch has no PR clock; say so.
16. **Budgets that fail the job:** once a job is fast, nothing keeps it fast. Propose a time budget per stage from
   this week's p90 plus a margin (waiting, setup, lint, typecheck, each test shard) and a step that fails the job
   when a stage goes over it, naming the stage. A budget is a check like any other: it catches the change that made
   things slow in the pull request that made it, not weeks later in this audit. Set it loose first (p90 plus 50%)
   and tighten it as fixes land; a budget that fails on a normal run is a flake.
17. **Shards prove they ran every file:** with sharded tests, list the test files each shard ran, and add a last
   step that checks the shards together ran every file once. A shard that crashed early, a glob that missed a
   folder, or a new file no shard picked up otherwise passes green. Shards that share a database or a port can
   fail each other at random: give each shard its own throwaway database (a name with the shard number, created
   and dropped by the job). Balance shards from file times the main branch records on each full run, not from a
   guess.
18. **One plugin holds the build:** when a build or transform step is a top step, read the tool's own timing
   report once (Vite: the plugin timings it prints after a build; TypeScript: `tsc
   --extendedDiagnostics`; webpack: `--profile`; Babel in Jest: a cold run against a warm one). One plugin hook is
   often most of the step, because it does slow work (a full parse) on every file to find something few files
   have. A cheap text check before the slow work fixes it: get-based skipped the parse for files without the word
   `meta`, and its build step went from 3m25s to 53s
   ([get-based#1744](https://github.com/elkimek/get-based/pull/1744)). The check must never skip a file the slow
   path would change: prove it with a test for the odd case and a build compared file by file against the old one
   (only build ids may differ). Time it against a control run on the same day.

## Already right

List what you checked and found fine (0 holes, 0 flakes, timeouts set, filters working). The report keeps it, so a
later week can see what changed.
