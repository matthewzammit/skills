# Dev loop audit: <from> to <to>

Window: <from> 00:00 to <to> 00:00 (<timezone>). <N> sessions, <N> tool calls, <N> CI runs, <N> commits on <main>.
Scripts: dev-loop-audit <version or commit>; <any config or script change since last run, and what it moves>.

## Summary: minutes lost

| Area | This week | Last week |
|---|---|---|
| CI | <people-min; holes; red; billed runner-min> | |
| Gate | <waste min; real catches> | |
| Agent time | <waits, retries, refusals, long calls> | |
| Verification | <agent commits and verified share; checks re-run until green; fix loops; sleeps added to tests> | |
| QA (<add-ons>) | <avoidable min (estimated); total wall + model on N inputs; per input> | |

<Two or three sentences: the biggest change and why.> <Labels against the last report: N new, N repeat, N grew,
N back. If the last report read this window in part: which findings are new only because the data is now complete.>

## Reliability (ranked by minutes)

1. **`<new | repeat | grew | back>` <Area>, ~<N> min, <measured | estimated>: <what broke>.** <Evidence: ids.> <Cause.>
   <For repeat, grew or back: the last report's number, and for repeat where its fix waits.>

## Proof of agent work (ranked by minutes, or by what is left unproven)

- Proof on commits: <N> agent commits; <N> verified, <N> none, <N> unstamped; verified share <N>% (last week <N>%).
- Re-run until green: <N> (evidence: session, time, command). Sleeps and retries added to tests: <N> (commit, file).
- Fix loops: <N> checks failed 4 or more times before the person was asked (session, command).
- Verify step: <skill or command, or none>; <N> runs, median <N> s. Judges out of reach: <which, or "already right">.

## Speed

| Metric | Baseline (first row) | Last week | This week |
|---|---|---|---|
| CI run median / p90 | | | |
| CI queue median | | | |
| Billed minutes | | | |
| Push median / p90 | | | |
| Agent wall / model | | | |
| Waiting on agents / on background jobs | | | |
| Sleep-only calls / nominal sleep | | | |
| QA per input | | | |
| Check step median / batched share | | | |
| Verify step median / p90 | | | |

<`agent_wait_min` and model time from before job waits were counted apart do not compare; say so when last
week's row has no `job_wait_min`.>

<What got slower and from when; what got faster. The longest job chain and its slowest steps.>

## Already right

- <checked and fine>

## Not checked

- <what, and why>

## Past fixes still holding?

- <fix from <date>: holds | not holding (number) | cannot check>

## Verification of the top findings

- <finding>: holds | downgraded to <N> | dropped (why).

## Proposed fixes, ranked by minutes saved per week

1. **`<new | repeat | grew | back>` <Reliability | Speed>, <area>: <fix>.** <File or doc to change, what to change.>
   Saves ~<N> min a week (<measured | estimated>). Risk <low | medium | high>. <"Write a plan" if bigger than a day.>
   <For a repeat: not built, or built on <branch> / in <pull request> and not merged; what it waits on. A repeat
   that waits on a pull request or a person is listed, not asked again.>

## Built

<Filled in after the person picks: the branch, the pull request, one line per fix and how it was checked.>
