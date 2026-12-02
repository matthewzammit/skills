# The weekly delta pass

Offered at the end of the first full pass, and by `setup`. One weekly run over what changed, never two: pick the
place it runs from what the person already has.

## 1. Look for a weekly run already there

- **weekly-audit with a weekly run for this repo:** its config is `.weekly-audit/config.json` in the repo or
  `~/.claude/weekly-audit/<repo>/config.json`, and its `routine` names a task. Then recommend adding this skill to it:
  one routine, one record, one list. weekly-audit runs the delta pass as one of its review agents and files what it
  finds with the rest.
- **A task that already runs `/adversarial-audit since-last` for this repo** (list the scheduled tasks and read each
  prompt): recommend keeping it, and record its id.
- **Neither:** offer this skill's own weekly run (section 3).

Never create a second weekly run for the same repo.

## 2. Join weekly-audit

On a yes, add `"adversarial-audit"` to the `skills` list in weekly-audit's config, and write
`"weekly": { "via": "weekly-audit" }` in this skill's config. Nothing else changes: weekly-audit's scope (the commits
since its last record) is the range, and it gives this skill's delta pass the brief in
[../templates/weekly-audit-brief.md](../templates/weekly-audit-brief.md). If weekly-audit's config lists `skills`
but its routine was declined, say so: joining it adds nothing until it runs.

## 3. Its own weekly run

The same steps weekly-audit uses to create its routine:

1. **Fill the prompt** in [../templates/weekly-routine.md](../templates/weekly-routine.md). A run starts with no memory
   of this session, so the prompt names everything: the repo's absolute path, the main branch, the records folder,
   the ticket tool.
2. **Turn the day and time into cron**, in local time: Monday 09:00 is `0 9 * * 1`. Pick a day a weekly-audit or
   another heavy run does not use, so two long runs never share the machine.
3. **Confirm in one message**: the day and time, where it runs, the task name, and that it never fixes, merges or
   posts. Create it only on the person's clear yes in chat.
4. **Create it**:
   - **On this computer:** `create_scheduled_task` with the id `adversarial-audit-<repo>`, the title "Adversarial
     audit, <repo>", the cron line and the filled prompt. It runs while the Claude desktop app is open; a missed run
     starts on the next launch.
   - **In the cloud:** the `schedule` skill with the same prompt and cron line. A cloud run clones the repo fresh and
     loads no installed skills, so this skill must be committed to the repo's `.claude/skills/` first.
   - **Neither tool in this session:** give the manual steps from the template. Without the Claude desktop app or the
     cloud, the person's own scheduler (cron, launchd, Task Scheduler or a CI job) runs `claude -p "<the filled
     prompt>"` in the repo on the same schedule.
5. **Offer one test run now.**
6. **Write the outcome** in this skill's config: `"weekly": { "schedule": "Mon 09:00", "where": "this computer",
   "taskId": "<id>" }`, or `{ "declined": "YYYY-MM-DD" }`.

## Cost

A quiet week costs almost nothing: the plan script reads git, and every area is skipped. A busy week reads one or two
helpers' worth. The budget caps full area reads at 2 a run, so a big week spreads over the next ones.
