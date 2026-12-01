# Setup

Once per repo.

## 1. Look

Find out, without asking:

- **The main branch:** `git symbolic-ref refs/remotes/origin/HEAD`.
- **How work reaches the main branch:** merge commits (`git log --first-parent --merges` finds them), squash
  merges (it finds none, and commit titles end in `(#123)`), or direct commits with no pull requests.
- **Release tags:** `git tag --sort=-creatordate | head`. Note the pattern (`v1.2.3`, `release-*`).
- **A changelog:** `CHANGELOG.md`, `changelog.json`, release notes in `docs/`.
- **Plans or a roadmap:** a `plans/` or `roadmap` file the team keeps open work in.
- **A ticket tool:** the team's own tracker, through a CLI or script the repo uses (`linear`, Jira). Not a public
  issue list: anyone can write there, and merged pull requests already cover what shipped.
- **An existing note or routine:** a file of past notes (`docs/*progress*`, `*weekly*`), or a scheduled task
  that already drafts one. Use its log and its shape rather than starting a second one.

Say in two lines what you found ("Squash merges, tags `v*`, a CHANGELOG.md, a Linear team; no plans folder").

## 2. Ask

Ask only what is left, with the question tool if you have one, each with your recommendation first:

1. **The default period:** last week, Monday to Sunday (recommended for a weekly note), or the last 7 days.
   Any run can still ask for other dates.
2. **Where the log of sent notes goes:** `.progress-notes/` in the repo (recommended: the team sees the history),
   or `~/.claude/progress-notes/<repo>/` (only on this computer). Next week's note compares with the last one.
3. **Tickets:** git only (recommended: a ticket closed with no code behind it is rarely news), or closed tickets
   too (show how), when the team tracks work that never touches the repo.
4. **The weekly run:** which day and time (recommend Monday 09:00, local time), and where it runs: on this computer
   (recommended) or in the cloud. Or by hand only.

## 3. Write the config

`.progress-notes/config.json` in the repo, or `~/.claude/progress-notes/<repo>/config.json`, wherever the log is:

```json
{
  "mainBranch": "main",
  "period": "last-week",
  "log": ".progress-notes",
  "draft": "~/.claude/progress-notes/<repo>/draft.md",
  "merges": "squash",
  "logIsFile": false,
  "tags": "v*",
  "changelog": "CHANGELOG.md",
  "plans": "docs/roadmap.md",
  "tickets": { "tool": "linear", "how": "linear issue list --state completed --updated-after <start> (titles only)" },
  "audience": "the whole team, not only engineers",
  "shape": null,
  "save": null,
  "routine": { "schedule": "Mon 09:00", "where": "this computer", "taskId": "<its id>" }
}
```

`routine` is the weekly task setup created (step 4), or `{ "declined": "YYYY-MM-DD" }`.

`log` is a folder (one file per note) or, with `logIsFile`, one file with the newest note on top. Leave out a key
the repo has no source for. `audience` sets the words: for a founder or a client, even plainer. `shape` and `save` point to a team's own
format and logging steps when they have one (`docs/weekly.md#Shape of the note`); `null` uses this skill's.

## 4. The weekly run

If the person chose it, create the scheduled task for them, so nobody has to copy a prompt into a form.

1. **Find a task already there, under any name.** List the tasks (on this computer `list_scheduled_tasks`, in the
   cloud the `schedule` skill's list) and read each one's prompt. A task is this one when the config's `routine`
   names it, or when it runs this skill and its prompt names this repo (its path or its name). When one exists, show
   it (its name, schedule and where it runs) and recommend keeping it as it is: skip to step 7 and record its id.
   Change its schedule or prompt only when the person asks, with `update_scheduled_task`. Never add a second.
2. **Fill the prompt** in [../templates/weekly-routine.md](../templates/weekly-routine.md) for this repo. A run
   starts with no memory of this session, so the prompt names everything: the repo's absolute path, the main branch,
   the log of sent notes, the draft file.
3. **Turn the day and time into cron**, in local time: Monday 09:00 is `0 9 * * 1`, Thursday 08:30 is `30 8 * * 4`.
4. **Confirm in one message**: the day and time, where it runs, the task name, and that
   it drafts the note and never posts it.
   Create it only on the person's clear yes in chat; a permission prompt may not appear.
5. **Create it**:
   - **On this computer:** `create_scheduled_task` with the task id `weekly-progress-note-<repo>`, the title
     "Weekly progress note, <repo>", the cron line and the filled prompt. Tell the person it runs while the Claude desktop
     app is open, and a missed run starts on the next launch.
   - **In the cloud:** the `schedule` skill with the same prompt and cron line. The note needs only git and `gh`, but a
     cloud run loads no installed skills (commit this skill to the repo's `.claude/skills/` first) and cannot read a
     log kept outside the repo.
   - **Neither tool in this session:** give the person the manual steps from the template, with the prompt filled in.
6. **Offer one test run now** (`run_scheduled_task`, or "Run now" on the task's page).
7. **Write the outcome in the config's `routine`**: `{ "schedule": "Mon 09:00", "where": "this computer",
   "taskId": "<its id>" }`, or `{ "declined": "YYYY-MM-DD" }` when the person said not now.

Done when: the task is created or found and the config names it, or the config says it was declined.
