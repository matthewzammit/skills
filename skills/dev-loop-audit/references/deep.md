# The deep run (`/dev-loop-audit deep`)

The weekly run looks for known kinds of waste. It misses a fix that costs a few minutes a week, however easy it is. The
deep run does three things the weekly run does not: it charges **every** minute of a long window to a kind of call,
reads the **source** of the slowest helpers to find the cause, and proves each fix by **replaying real past calls**.

It answers four questions: how much time was spent waiting, what can be many times faster, how big each win is, and
what each one risks.

It uses a lot of tokens. So: free numbers first, then the cost, then a list, and it builds only what the person picks.
Follow these steps **instead of** steps 2 to 7 of the skill. Read-only until the person picks.

## 0. When

By hand, when someone asks where tool calls are slow or what could be much faster, every 1 to 3 months, or when a
weekly run says agent time grew. Never on a schedule. Setup (step 1 of the skill) must have run.

The window is `--days 28` unless dates are given. Claude Code deletes old transcripts (`cleanupPeriodDays`, 30 days by
default), so the data may start later than the window. The time map prints the oldest call it found.

Done when: you can say the window, and that setup has run.

## 1. The free numbers

No tokens beyond reading the output, no network. `$OUT` is a scratch folder, never in the repo.

```bash
node ${CLAUDE_SKILL_DIR}/scripts/transcripts.js --days 28 --out $OUT/calls.json
node ${CLAUDE_SKILL_DIR}/scripts/metrics.js --calls $OUT/calls.json --out $OUT/metrics.json > $OUT/metrics.txt
node ${CLAUDE_SKILL_DIR}/scripts/time-map.js --calls $OUT/calls.json --metrics $OUT/metrics.json --json $OUT/time-map.json > $OUT/time-map.txt
```

Show the person:

- **How much time was spent waiting:** tool own time, plus waiting on agents, plus waiting on background jobs. Give
  the total and the three parts. Model time and waiting on the person are shown apart: they are not tool waits. The
  hours are added over sessions that ran at the same time, so they are not hours of their day.
- Any single wait that is a large part of the total, by name (the time map lists the longest). Often nobody was there.
- The top 10 kinds, with minutes and share.
- The days really found, when that is fewer than the window.

Before you show the table, read the names. A name you cannot explain (a shell word, a made-up program) means the
command was read wrong: open a few of its calls in `calls.json` and say so.

Done when: the person has the total, its three parts and the top 10 kinds.

## 2. Say the cost and STOP

Say "This uses a LOT of tokens." and give the estimate the time map printed: tokens with 1 helper and with 4, minutes,
and that building the picks costs more than the audit. Then ask, with three choices:

1. **Full dig**: up to 4 helpers, one per group of kinds.
2. **One group only**: the biggest one. Recommend this when one group holds over half the time; else recommend the full
   dig.
3. **Stop here** with the table. It is already useful.

**Wait for the answer.**

Done when: the person chose.

## 3. Dig

Up to 4 read-only helpers at once (the Agent tool), each with [../templates/deep-brief.md](../templates/deep-brief.md)
filled in, one per group of related kinds with the most minutes. For example: push and checks; simulator or browser;
waits and network scripts; round trips (lone reads), hooks and agent waits. Do not split one group between two helpers.

Done when: each helper returned its findings in the brief's shape.

## 4. Check it yourself

- Re-count the five biggest from `calls.json`.
- Reproduce each cause that can be reproduced safely (read-only, no posting, no builds on a busy machine).
- Take out overlaps: savings that share the same minutes are not added together.
- Drop what an earlier report already built or refused.
- A speed-up you did not time is an estimate. Say so.

Done when: every finding is "holds", "downgraded" (with the new number) or "dropped" (with why).

## 5. The list, then STOP

Numbered, biggest saving first, in three groups. For 4 weeks of data: **big** 50 minutes or more, **medium** 20 to 49,
**small** under 20. For another window, scale those. Each item:

- the problem, in one or two plain sentences;
- the fix;
- minutes saved in the window, and whether the time is **gone** or **moved** (moved: the work still runs, but nobody
  waits for it);
- how many times faster. Say "not 10x" when it is not, so the person sees at once which ones are;
- risk **low**, **medium** or **high**, and what could go wrong.

High risk items go in their own short list, "do not do", with why. When the person or the config asks for a label on
each item, put it at the top of each. Say that everything here is an estimate until built, and give the total saving
with overlaps taken out.

End with: "Which should I build? Numbers, 'all low risk' or 'none'." **Stop and wait.**

Done when: the person has the list and the question.

## 6. Build only the picks

On new branches from the main branch, with the repo's own checks green. Low risk picks may share one pull request; each
medium risk pick gets its own. Never merge. Prove each by its kind:

| The fix is | Prove it by |
|---|---|
| a guard or hook | Replay every past command from `calls.json` through the old and the new one; only the intended answers differ. Sessions already open keep calling the old hook file, so leave a small one behind for two weeks. |
| a cache, a skip or a narrower check | Plant real errors, one of them in a file that did not change but uses one that did, and compare with a run that has no cache. |
| work moved to the background | Change a file while it runs: it must notice and refuse. |
| a script whose output people read | Old and new dry run, byte for byte the same. |
| a faster step on screen | The same screens both ways. |
| any speed claim | Old and new in turn, three times each, on a quiet machine. |

Done when: each built pick has its proof, or is marked as not proven with why.

## 7. Record

Write `<records>/deep-<YYYY-MM-DD>.md` with: the window and the days found, the map, the list, what was picked, and for
each built fix the saving **measured** next to the estimate. Add one line per fix saying what the next weekly run should
see if it holds. No trend row. When several branches would each add a line to the same file, put all the lines in one
of them.

Done when: the record exists.

## Shapes worth looking for

Each was found in a real run.

- `tail -f log | grep -m1 word` does not end on the match; `tail` notices only at its next write. 12 of 15 ran until
  their time limit.
- A wait that knows only the success word polled 9 minutes for a build that had died in 3 seconds.
- A loop's "nothing changed" test compares raw text whose order changes on every read, so it never stops early.
- A search over shortened labels: the text was on the screen and never matched.
- Pages read one after another, and a page cap that silently hides older items (14.5 s to under 3 s, and it found more).
- An end-of-turn hook that asks the network before it reads its own "done" note.
- Many hooks per call: count the processes, but measure first. The estimate said 25 minutes saved; the real number
  was 7.
- A cache cleared whole when one file changed, where only that file and what imports it had to go.
- A skip keyed on the commit instead of the content, so an amended message runs everything again.
- One request per item in a script (38 s to 7 s when read together).
