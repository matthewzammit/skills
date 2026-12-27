# The report

One file per run, `<records>/<YYYY-MM-DD>.md` (the run's date), from [../templates/report.md](../templates/report.md).
The person reads the summary; the rest is evidence for a later week.

## Rules

- **Rank by minutes lost per week**, across all areas. A problem that costs people time ranks above one that costs
  only runner minutes.
- **Measured or estimated:** every number from a script or a command is measured; anything else says "estimated"
  and how (for example "27 min, estimated from two failed builds of ~13 min").
- **Evidence:** a run id, a file and line, or a session and tool_use id for each finding.
- **Already right** keeps what was checked and found fine. **Not checked** keeps what could not be checked and why
  (no billing access, no transcripts for people's own pushes, the machine too busy to time the gate).
- **Verified:** each of the top five says holds, downgraded or dropped (SKILL.md step 5).
- **Labels against the last report:** every finding and every proposed fix carries one label, so a reader never
  takes a known item for one the last run missed.
  - `new`: not in the last report.
  - `repeat`: found or proposed before and not done. Say which: not built, or built but not merged or not on the
    main branch yet, and where it waits (a branch, a pull request). When it waits on something outside the fix (an
    open pull request, a person's decision), name that wait instead of asking again to build it.
  - `grew`: found before, and more minutes now. Give the last number and this one.
  - `back`: built before, and not holding this week (it also goes under "Past fixes").

  Why: a run once listed a fix as new when the run before had found it and chosen to wait, because the same fix was
  built on another branch and not merged. The reader thought the audit had missed it.
- **After a partial report:** when the last report read the same window only in part (SKILL.md step 2), the summary
  says which findings are new only because the data is now complete.
- **Past fixes:** for each fix built after an earlier report, say whether it holds this week, from the numbers.
- **Both totals, before and after:** end the summary with total CI time and cost for the week against last week,
  and against the week before the first fix, so the reader sees where all the fixes have got to.
- **What needs the person:** fixes that need an account, a secret or a bigger bill (a paid runner, warm machines,
  a runner image with the toolchain baked in) go in one list at the end, each with its expected monthly cost and the
  minutes it saves. Everything else is proposed as normal.
- **Plain words.** Short sentences. A recommendation with every choice.

## Trend columns

`metrics.js --append-trend` writes one row per window to `<records>/trend.csv`. A row for the same start date is
replaced, so a re-run does not double it. Rows stay in date order, so a skipped week read late lands in its place, and
`metrics.js --weeks-to-audit` finds any week with no row. Empty means not measurable that week; never fill a guess.

| Column | Meaning |
|---|---|
| `week`, `days` | Window start (local date) and length |
| `ci_runs`, `ci_failed`, `ci_flaky`, `ci_holes` | All runs in the window; failed; flaky (workflow and commit); holes |
| `ci_run_median_s`, `ci_run_p90_s` | Wall time of successful CI runs |
| `ci_queue_median_s` | Job queue wait in successful CI runs |
| `ci_billed_min` | Estimated billed minutes, all workflows |
| `agent_sessions`, `agent_calls` | Main-thread sessions and tool calls |
| `agent_wall_min`, `agent_model_min` | Tool wall time (union) and model time between calls (time waiting on a background agent or job is not in it; older rows count differently, see `job_wait_min`) |
| `calls_over_60s_min` | Minutes in calls over 60 s |
| `sleep_only_calls`, `sleep_nominal_min` | Calls that only sleep; nominal sleep minutes in all calls |
| `retries`, `hook_refusals` | Same failed command run again; calls a hook refused |
| `push_median_s`, `push_p90_s`, `push_failed` | Agent `git push` times (the hook runs inside) and failures |
| `gate_median_s` | The config's gate commands run by hand |
| `gate_then_push`, `gate_then_push_min` | Gate commands run by hand in the foreground and followed by a push in the same session within 30 minutes; their minutes. Added later, so a trend file from before has empty cells for older weeks |
| `qa_inputs`, `qa_wall_min`, `qa_model_min`, `qa_per_input_s` | Taps and clicks; QA time; QA time per input |
| `check_step_median_s`, `batched_step_share` | Input to screen seen; share of inputs whose look shared the message |
| `agent_wait_min` | Minutes the main thread waited for a background agent: from its launch to its hand-back or the call that reads its result back, and any gap before an agent's hand-back (references/checks-agent-time.md "Agent wait and job wait"). Added later, so a trend file from before has empty cells for older weeks |
| `until_misses`, `until_miss_min` | Calls that waited with `--until` and whose output says the wait timed out or matched nothing; their minutes. Added later, like `agent_wait_min` |
| `ci_stuck_queued` | CI runs still queued or in progress more than 6 hours after they were created, at audit time (ids in `ci.txt`). Added later, like `agent_wait_min` |
| `agent_commits`, `verified_share` | Agent commits in the window; the share with a stamp that says how they were checked (not `none`, not unstamped), 0 to 1. Empty when the repo has no history for the window. Added later, like `agent_wait_min` |
| `test_waits_added` | Sleeps and retries added to test files in the window (`checks.json`). Added later |
| `rerun_green`, `fix_loops` | Checks that failed then passed with no edit between; checks that failed 4 or more times in a row before the person was asked. Added later |
| `verify_median_s` | Median time of the verify commands in the config's `verification.commands`. Empty when none are named. Added later |
| `job_wait_min` | Minutes before a background job's hand-back (a `Bash` or `Monitor` launch) in the gap where it lands. Last column, added later. `agent_wait_min` and `agent_model_min` from rows without it do not compare with rows that have it: they counted job waits as agent waits, and missed most hand-backs |

Compare weeks per input, not in totals: the amount of testing moves a lot from week to week.
