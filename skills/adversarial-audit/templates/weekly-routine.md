# Weekly delta pass routine

A scheduled task that runs `/adversarial-audit since-last` once a week over what changed since the last pass. It
writes the delta record, updates the ledger, files tickets if the config says so, and says when a full pass is due.
**It never fixes, merges or posts.**

Setup creates it when you say yes ([../references/routine.md](../references/routine.md)). These are the steps by hand.

**On your computer:** in the Claude desktop app, open the Code tab, then Scheduled, then New task. Under Advanced
settings, turn on "Only on this computer", pick your repo's folder, set it to Weekly, paste the prompt below, and
create it.

**In the cloud** (`/schedule` in Claude Code): commit this skill into the repo's `.claude/skills/` first, since a
cloud run loads no installed skills.

**Without either:** your own scheduler (cron, launchd, Task Scheduler or a CI job) runs `claude -p "<the filled
prompt>"` in the repo folder on the same schedule.

## The prompt

```
Run /adversarial-audit since-last on <repo path>.

This run is non-interactive: never ask me a question. Where the skill would ask, take its recommended answer.

- Work from origin/<main branch>. Run the plan script and follow its routes and budget.
- If nothing changed since the last run, update lastRun in <records folder>/areas.json and end with
  "Nothing changed since <date>."
- Write the delta record to <records folder>/pass-<N>/delta-<today>.md. Do not commit it.
- <If we file tickets: file new findings with <how>, under the open "Security Audit pass <N>" epic.>
- Never fix, merge, post or start a full pass. If a full pass is due, say so in the last line.
- Never send a request to a live system.
- End with the plain summary: new findings, open findings that changed, guards re-checked, and whether a full pass
  is due.
```

## Pause or test it

- Run it now from the task's page ("Run now").
- Pause it by turning the task off.
- Dry run by hand: `/adversarial-audit since-last` in the repo, then read the delta record.
