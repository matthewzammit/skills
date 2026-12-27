---
name: dev-loop-audit
description: "Development loop audit for a repo - CI, git hooks and AI agent time (failures, flakes, holes on the main branch, slow jobs, billed minutes, slow pre-push gate, Claude Code's waits and retries), ranked by minutes lost, with a trend and fixes to pick. Use when someone asks why CI or the agent is slow or flaky, wants a CI audit, or wants a weekly audit scheduled. Its `deep` mode audits weeks of agent history: use it when asked where tool calls were slow, to audit my history for slow tool calls, how much time agents spend waiting, or what could be 10x faster, ranked by size of win and level of risk. `deep` uses a lot of tokens, so it shows the cost and a list before building anything. For a slow app or high bills for users use performance-cost-audit instead."
argument-hint: "[setup | deep | last week | last 7 days | YYYY-MM-DD YYYY-MM-DD]"
---

# Dev loop audit

Measure where the development loop lost time last week, rank every problem by **minutes lost**, prove the top
ones, and ask which fixes to build. Three areas, one ranking: **CI** (GitHub Actions), the **gate** (git hooks and
the checks people run before a push), and **agent time** (what Claude Code spent waiting, retrying and checking its
work on a simulator or in a browser). Agent time is often the biggest cost and the one nobody measures.
A fourth list asks where agent work is **not proven**: stamps on commits, checks re-run until green, a verify step.

A slow app for its users, or what it costs to run, is not this skill: use
[performance-cost-audit](../performance-cost-audit/). A computer that runs out of CPU, memory or disk is
[compute-audit](../compute-audit/).

Talk to the person in short, plain sentences, with a recommendation. Every number comes from a script or a
command; an estimate says "estimated". **Read-only until the person picks fixes**: the only files you write before
that are the record and the trend row.

Scripts (Node 18+, no installs) are in `${CLAUDE_SKILL_DIR}/scripts/`. Run them from the repo root. Put their
output in a scratch folder (`$OUT` below), never in the repo.

## Deep run

`$ARGUMENTS` starts with `deep`, or the person asks where tool calls are slow, how much time agents spend waiting,
what could be 10x faster, or for a ranking of wins by size and risk: do step 1, then follow
[references/deep.md](references/deep.md) **instead of** steps 2 to 7. It charges every minute of the last 4 weeks to
a kind of command, reads the source of the slowest ones, and builds only what the person picks. It uses a lot of
tokens, so it shows the free numbers and the cost, and stops, before it digs.

## 1. Setup (first run only)

If the repo has no dev-loop-audit config (`.dev-loop-audit/config.json`, or `~/.claude/dev-loop-audit/<repo>/config.json`), or
`$ARGUMENTS` is `setup`, follow [references/setup.md](references/setup.md), then stop if the argument was `setup`.

Done when: a config exists and says where records go, which workflows are CI, the add-ons, and how tickets are filed.

**No weekly run yet:** when a run started by hand finds a config whose `routine` has no `taskId` and no `declined`
date (an older config holds only text there), look for an existing task first
([references/setup.md](references/setup.md) step 4, item 1). If one exists, offer only to record its id in the
config. If none does, recommend the weekly run in one line at the end and, if the person agrees, create it.

## 2. Window

From `$ARGUMENTS`: empty or "last week" means every full week not audited yet, not only last week, so a week a run
skipped is never lost. Run `date` first; never guess today. Then
`node ${CLAUDE_SKILL_DIR}/scripts/metrics.js --weeks-to-audit <records>/trend.csv` prints one `--from A --to B` per
week with no trend row (the last 8 weeks, oldest first; at most 4, and it says how many older ones it left out).
Measure each week on its own (step 3, one `$OUT` folder each) and append one trend row each (step 6); write one report
that covers them all, with the numbers per week and the newest week first. No trend file yet: last week only.
"last 7 days" is `--days 7`; two dates are `--from A --to B` (`--to` is the day after the last day): these read
exactly that window.
Read the record folder's `trend.csv`, the last weekly report (`YYYY-MM-DD.md`) and the newest `deep-*.md`, if any (check
that its built fixes hold), so you know last week's numbers and past fixes. In the
last report, read its findings, "Proposed fixes" and "Built" sections too: step 7 labels each finding and fix
against them. For each fix it proposed and did not build, check where it stands now: built on a branch or in an open
pull request and not merged, merged to the main branch, or still waiting on a person's decision.

If `--weeks-to-audit` prints no week (every full week already has a row), say so and audit the current week so far
instead:
`--from <this Monday> --to <tomorrow>`. Mark every number in the report as partial, and do not append a trend row
that would later be mistaken for a full week.

Done when: you can say the window (or the weeks) in one line, you have last week's row (or know this is the first run), and you know
where each of the last report's unbuilt fixes stands.

## 3. Measure

```bash
node ${CLAUDE_SKILL_DIR}/scripts/ci-runs.js <window> --out $OUT/ci.json > $OUT/ci.txt
node ${CLAUDE_SKILL_DIR}/scripts/repo-checks.js <window> --out $OUT/checks.json > $OUT/checks.txt
node ${CLAUDE_SKILL_DIR}/scripts/transcripts.js <window> --out $OUT/calls.json
node ${CLAUDE_SKILL_DIR}/scripts/metrics.js --calls $OUT/calls.json --ci $OUT/ci.json --checks $OUT/checks.json --out $OUT/metrics.json > $OUT/metrics.txt
```

`<window>` is the same options for each, one per argument (in zsh, an unquoted `$VAR` does not split: use an
array). `ci-runs.js` needs GitHub Actions and `gh` signed in; it checks the API rate limit first and says so if it is low.
When the remote is not on GitHub or `gh auth status` fails, skip `ci-runs.js`, leave `--ci` off the `metrics.js`
line, and record CI as "not checked" with why. When ci.txt says "CI runs on pull requests only; holes not measured",
report holes as not measured, not as zero. Each `gh` or `git`
call may take 300 s; on a timeout the script names the call and the `DEV_LOOP_AUDIT_TIMEOUT_MS` value to run it again with.
`repo-checks.js` reads the files as they are now and lists the commits since the window end that changed workflows
or hooks: a finding one of them fixes is reported as "fixed since", not as open. If a script
misses a command shape this repo uses (its own helper scripts), add a tag to the config's `tags` and run again;
never write a second parser. Cross-check the busiest session: `transcripts.js <window> --check <session>`
counts its calls with a plain reader; the number equals its `calls` under Sessions in `metrics.txt`. (A grep of
the whole transcript counts other weeks, replays and subagents, so it is always higher.)

Agent time reads Claude Code transcripts only. When `transcripts.js` says "No transcript folders matched" (another
agent, or another machine), its zeros are not measurements: report agent time under "not checked", say why, and
audit CI and the gate as usual.

Done when: each output exists, or `ci.txt` is skipped and CI is recorded as "not checked" with why; and the
cross-check holds or you know why it differs.

## 4. Two loops, in parallel

Launch two agents at once (the Agent tool), each with [templates/loop-brief.md](templates/loop-brief.md) filled in:

- **Reliability**: what failed, what reached the main branch unchecked, what wasted runs or time, and where agent
  work is not proven (the verification list owns most of this).
- **Speed**: where the time went even when nothing failed, against the trend, and the biggest wins, including how
  long the verify step takes.

They read the outputs from step 3 and the check lists: [references/checks-ci.md](references/checks-ci.md),
[references/checks-local.md](references/checks-local.md), [references/checks-agent-time.md](references/checks-agent-time.md),
[references/checks-verification.md](references/checks-verification.md),
plus [references/addon-mobile.md](references/addon-mobile.md) and [references/addon-web.md](references/addon-web.md)
when the config turns those on. Each returns findings with evidence ids and minutes.

Done when: both loops have returned, and every item in the check lists that applies has a result (a finding,
"already right", or "not checked" with why).

## 5. Verify the top 5

For the five findings with the most minutes, across both loops, re-check the raw evidence yourself: open the run
(`gh run view <id> --log-failed`), re-count in `calls.json`, read the transcript lines by tool_use id. Try to prove
each one wrong. Drop or downgrade what does not hold, and say so in the report.

Done when: each of the five is "holds", "downgraded" (with the new number) or "dropped" (with why).

## 6. Record

1. Write the report from [templates/report.md](templates/report.md) to `<records>/<YYYY-MM-DD>.md` (the run's date),
   following [references/report.md](references/report.md).
2. Append the trend row: `node ${CLAUDE_SKILL_DIR}/scripts/metrics.js --calls $OUT/calls.json --ci $OUT/ci.json --checks $OUT/checks.json --append-trend <records>/trend.csv`.
3. If the config files tickets: follow its `tickets.how` exactly (its naming, its commands, which fixes get a ticket).
   Where it is silent: one parent named "Dev loop audit, YYYY-MM-DD" and one ticket per proposed fix under it.
   Never reuse an earlier run's parent.

Done when: the report and the row exist, and tickets are filed if the config asks for them.

## 7. Report and ask

Reply in the chat, short:

- Minutes lost per area (CI, gate, agent time), one line each, with the change from last week.
- What broke, most minutes first. What got slower or faster, most minutes first. What is already right.
- Every finding and every proposed fix carries one label, against the last report (step 2):
  - `new`: not in the last report.
  - `repeat`: found or proposed before, and not done. Say which: not built, or built but not merged or not on the
    main branch yet, and where it waits (the branch, the pull request). A repeat that waits on something outside
    the fix (an open pull request, a person's decision) names that wait. Do not ask again to build it.
  - `grew`: found before, and it costs more minutes now. Give both numbers.
  - `back`: built before, and not holding this week.
- If the last report read the same window only in part (a partial report, step 2), say which findings are new only
  because the data is now complete, so they do not read as missed last time.
- The proposed fixes, numbered, ranked by minutes saved a week, each marked Reliability or Speed and its area,
  with your pick. Each fix says what it does to both clocks: billed minutes and how long someone waits. A fix
  that cuts one and raises the other says so ("parallel jobs: 2 min less wait, +3 billed min a run"). Drop a speed
  fix that hides a failure or checks less (references/checks-ci.md "Rules a speed fix never breaks"). Fixes that
  need an account, a secret or a bigger bill come last, as one list with the monthly cost of each.

Then ask: "Which should I build? Numbers, 'all' or 'none'." **Stop and wait.**

When no `deep-*.md` is under 3 months old, or agent wall time per call grew three weeks in a row, suggest
`/dev-loop-audit deep` once, in one line. Never start it.

Done when: the person has the list and the question.

## If the person picks fixes

Build only those, on a new branch (`fix/dev-loop-audit-<date>`) from the main branch, one commit per fix, with the
repo's own checks green. A rule for agents (not code) goes in the repo's agent docs (`AGENTS.md`, `CLAUDE.md`).
A fix bigger than a day becomes a written plan instead of code. Open a pull request with the findings and what each
fix should change in next week's numbers. Never merge it. Add a line per fix to the report's "Built" section.
