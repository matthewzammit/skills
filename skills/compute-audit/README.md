<p align="center">
  <img src="../../assets/compute-audit.png" alt="Compute audit: your computer's history, heavy jobs and memory on the left, your agents in the middle, and on the right wins ranked by size and level of risk, with numbers from one real audit done by hand." width="100%">
</p>

# Compute audit

**Where were you bottlenecked by CPU, RAM and compute, and how can your codebase and workflows use less?** This skill
reads your agent history, looks at your computer now, finds the causes, and ranks the wins by size and level of risk.
Then it waits for your go-ahead.

For slow CI, hooks or tool calls use [dev-loop-audit](../dev-loop-audit/). For a slow app or high bills use
[performance-cost-audit](../performance-cost-audit/).

## Install

Follow [Install](../../README.md#install-30-seconds) in the main README, and pick compute-audit when it asks which
skills you want. The history part reads Claude Code's transcripts, so it is Claude Code only for now. In another agent
the history is "not checked" and the rest still runs.

## Run it

| You type | What it does | When |
|---|---|---|
| `/compute-audit` | The last 28 days, with today. | The computer is slow, freezes or fills up, or every 1 to 3 months. |
| `/compute-audit 2026-01-05 2026-01-12` | Those dates (the second is the day after the last day). | You know when it happened. |

When installed as a Claude Code plugin, the command is `/matthewzammit-skills:compute-audit`. It never runs on a
schedule.

You can also just ask:

> Audit my history using agents in this codebase and find places where we were bottlenecked by CPU, RAM and compute
> availability. How can we optimize our codebase and our workflows to use less compute? Rank them by size of win and
> level of risk (high, medium and low). Wait for my go-ahead before changing anything.

Ask for a label on each item and it goes at the top of each description.

## How it answers that

```
 history + now  ──▶  STOP: the cost  ──▶  causes  ──▶  STOP: the list  ──▶  builds
 (2 scripts,         no helpers, up       codebase     wins by size and     your picks,
  no tokens)         to 2, or stop        workflows    level of risk        each one proven
```

1. **History.** When the load, swap or disk went over a line, what heavy work (tests, builds, pushes, installs) ran
   then, and how often several ran at once, across sessions and helpers.
2. **Now.** Memory by app, development processes left running for days, free disk and your git worktrees.
3. **Causes.** What limits heavy work across sessions, what one push starts at once, what every worktree does again,
   what never stops, and which habits add load.
4. **The list.** Codebase, workflow and habit wins, ranked by size of win and level of risk. It waits for your yes.

## It can use a lot of tokens

It shows the free numbers first (no tokens beyond reading them), says the cost, and waits. The cheapest choice uses no
helpers. One real audit used 4 helpers: about 1.3 million tokens as Claude Code counted them for the helpers, in 16
minutes, and the helpers themselves helped push the load up.

## What a list looks like

Made-up numbers:

```
Episodes, last 28 days: 3 (load up to 90 on 8 cores, swap 9 GB of 16, disk down to 11 GB)
Heavy jobs at once: up to 3; alone 88% of heavy time

Big (a cause in several episodes, or a quarter of the RAM)
  1. Several sessions run the full test suite at once.
     Fix (codebase): a queue inside the push hook. Saves CPU and memory, estimated. Risk: medium, a push waits.
Medium
  2. Two dev servers have run for days.
     Fix (habit): stop the idle ones. 1.2 GB of memory, measured. Risk: low.

Which should I build? Numbers, 'all low risk' or 'none'.
```

## What one real audit found

One audit, done by hand, found 24 slowdowns over about four months, 9 of them from heavy jobs of several sessions at
once. The load in the history peaked at 419 on 12 cores (and went over 700 on the
night of the audit itself, with several audits running at once), one full test run held 7.4 GB, and a push ran about 38% slower
beside another heavy job. About 90% of heavy time had only one heavy job, so a queue costs little waiting. The fix that
was built is a two-line queue, and a push that waited over 7 minutes still reached GitHub.

**The steps were written from that one audit and have not been run end to end as this skill yet.**

## You stay in control

- It reads. Nothing is changed before you pick by number, and it never merges.
- It never kills or quits anything it did not start.
- It prints program and app names only, never command arguments or tokens.
- Your transcripts stay on your machine. The agent reads the numbers and some of the results behind them.

## Limits

- A load, swap or disk number is known only where someone printed it, so quiet hours are not measured.
- A job waiting in a queue still counts as running.
- A script with a name of its own is not seen as heavy work.
- `now.js` reads macOS and Linux, not Windows.
- Claude Code deletes transcripts after 30 days unless you raise `cleanupPeriodDays` in its settings.
