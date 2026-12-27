# Agent time (Claude Code transcripts)

Inputs: `metrics.txt` / `metrics.json` (Agent and QA sections) and `calls.json` for evidence. Every finding names a
session (first 8 characters) and a tool_use id or time.

## How it is measured (so weeks compare)

These rules are in the scripts. Change a rule in the script, never by hand in one report, and say in the report
when a script changed: a new rule moves the numbers a few percent.

- **Source:** `~/.claude/projects/<folder>/*.jsonl` for the repo's folders, main threads only (subagents are
  sidechains). A resumed session replays its history, so calls are de-duplicated by tool_use id.
- **Tool time** = a call's result time minus its start. **Model time** = from a result to the next call in the same
  session; gaps over 10 minutes and gaps with a human message in them are left out (that is the person, not the
  model).
- **Hand-backs:** Claude Code tells the main thread that a background task ended with a `<task-notification>`,
  written as a queued message, an attachment or a user record. The same text within two minutes counts once. Its
  `<tool-use-id>` (else its `<task-id>`) names the launching call, which was a background launch whatever its input
  said. An id that is no main-thread call belongs to a subagent's own job and is dropped.
- **Agent wait and job wait:** time before a hand-back in the gap where it lands is waiting, not model time:
  `agent_wait_min` when `Agent`, `Task`, `SendMessage` or `Workflow` launched the task, `job_wait_min` for `Bash`,
  `Monitor` and the rest. A hand-back that names no call counts as an agent's. Only that gap
  counts, never the time from launch to hand-back: while other calls run, the main thread is working. An agent with no
  hand-back on record counts the gap before the call that reads its result back by agent id. Where both are waited on,
  the minutes are the agent's. Without this, one week read about 130 minutes of waiting as model time. The five longest
  waits are listed (`background_wait_examples`): one overnight wait can be a quarter of a total, so name it.
- `agent_wait_min` and model time from before job waits were counted apart do not compare with newer ones.
- **Wall time** = the union of tool intervals. Calls sent in one message run in sequence or overlap, so a plain sum
  of tool times double-counts.
- **Person time:** a question to the person, a plan waiting for approval, or any call over 30 minutes (a
  permission prompt left open overnight) is the person's time, not the agent's. It is left out of tool and wall
  time and listed apart (`person_waits`, `person_wait_min`). Report it only when a pattern costs the person, such
  as the same approval asked for again and again.
- **Machine stalls:** 10 minutes or more in which no call starts or ends in any session, while a quick tool's call
  (a Read, an Edit, a task-list update) stays open across it. The machine slept, restarted or froze. Every call open
  across it is left out of tool and wall time and listed apart (`machine_stalls`, `machine_stall_min`); without this,
  one restart read as about 110 minutes of slow calls in three sessions. A long command alone in one session is not
  a stall. Check the cause with the system's power log before calling it a sleep or a restart (`pmset -g log` on
  macOS, `journalctl --list-boots` and `journalctl -b -1 -e` on Linux).
- **Sleeps:** the nominal seconds of every `sleep N`, Python `time.sleep(N)` and Node `setTimeout(fn, N)`, apart
  for calls that are only a sleep (`python3 -c "import time; time.sleep(N)"` alone is sleep-only too). The tool time
  of a command that contains a sleep is not all sleep.
- **Loops:** a shell `until` or `while` loop is unbounded unless it counts or reads a clock. A helper's own
  `--until` wait is bounded when the command gives it `--timeout N` (or `--timeout=N`). An `--until` call whose
  output says it timed out or matched nothing is an **until miss** (`until_misses`, `until_miss_min`); the config's
  `untilMissPattern` replaces the default `timed out|no match|not seen|gave up`.
- **Retries:** a Bash command run again within 10 minutes after the same command failed.
- **QA** (the agent checking its work on a device or in a browser; the add-ons say what counts): a QA episode starts
  after 20 minutes with no QA call. **Setup** is the QA tools' own wall time before its first input (coding in
  between does not count; `span_s` in the episode row is the elapsed time), **cold** when a build, an install, a dev
  server start or a start helper over 2 minutes ran first. A start helper that prints "ready in N s" counts N, not
  the whole call, so commands chained after it in the same call are not setup. A build sent to the background is not in setup. A **check step** is an input to the first screen the agent sees after it; it is **batched** when the
  look went in the same message as the input (one round trip instead of two).

## Reliability: what counts as waste

1. **Waits:** sleep-only calls, sleeps before a check that already waits, and unbounded `until`/`while` loops that
   ran over a minute (`loops_unbounded_over_60s`). A bounded wait on something real (a build) is fine. Until misses
   are waits that ran to their timeout: the screen never showed the text, so the wait or the text is wrong.
2. **Long calls** (`long_calls`, `calls_over_60s_min`): each is a build, a test run, a network call, a stuck
   command, or a wait. Only the last two are waste; a slow build is a speed finding.
3. **Retries** (`retries`, `retry_examples`): the same failing command again. Read why: a flaky tool, an error the
   output hid (a cut-off pipe), or the agent not reading the error.
4. **Refusals:** hook refusals, auto-mode classifier denials and permission denials each cost a turn. A rule the
   agent keeps hitting is a doc gap; a refusal of a correct action is a hook or settings gap.
5. **Repeated command shapes** (`top_bash_shapes`): a long command typed by hand dozens of times wants a script. A
   shape that is only `python3 - <<EOF` or `node -e` means the agent wrote throwaway code again and again: name what
   it computed. `top_bash_shapes_by_min` ranks the same shapes by time: a slow lookup run in a loop (a whole task
   list fetched once per name) shows there.
6. **Model time after errors** (`model_after_error_min`): the thinking an error cost.
7. **QA, per input** (`qa.per_input_s` = (QA wall + QA model) / inputs; a call that chains several taps counts each, and `axe touch` is a tap): the one number that compares weeks with
   different amounts of testing. Then: setup warm and cold, the check step median, the batched share, screenshots
   per input, and consecutive screens with no input between (looking twice at the same screen).
8. **Waiting on CI in the foreground:** `gh run watch`, or a loop over `gh run list` or `gh run view`, holds the
   session for the whole run. Sum the minutes of those calls. Fix: run it in the background, or a hook refuses the
   foreground shape.
9. **Blocking tool calls over 60 s, grouped by tool name:** from `calls.json`, take MCP and other tool calls whose
   tool time is over 60 s and group them by tool name (an expert or search tool that blocks the session for minutes
   is the usual one). Report calls and minutes per tool. Fix: run it in the background, or a hook refuses the
   foreground shape.

## Speed

- Compare every number with last week's trend row and the first row (the baseline). Name what got slower and from
  when (per-session numbers show who), and what got faster.
- Per session (`per_session`): the sessions that cost most per input, and why (setup-heavy, a new device, a
  failing helper, no batching). The fix for a pattern is a helper script or a rule in the agent docs, not a note to
  one session.
- Opportunities: the top 5 with minutes saved per week, cost and risk. When QA lost time, at least one is a QA fix.
