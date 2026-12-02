# Setup

Once per repo. It picks the review skills, where records go, how tickets are filed, and whether fixes are on.

## 1. Look

Find out, without asking:

- **The stack:** web (`next`, `vite`, `react`, `vue`, `svelte`, `astro`), mobile (`expo`, `react-native`, an
  `ios/` or `android/` folder, `pubspec.yaml`), a server or API, or a library. A repo can be more than one.
- **Review skills installed:** the skills this session lists (plugin skills included), plus
  `ls ~/.claude/skills .claude/skills ~/.agents/skills .agents/skills`, and for each one its description. Mark the
  ones that review code (security, accessibility, design, framework best practice, writing) and leave out the rest
  (email, document, deploy skills). When both come up empty, ask the person where their skills are installed before
  you say none are. When `adversarial-audit` is installed, check for its ledger (`areas.json` in the records folder
  its config names, `~/.claude/adversarial-audit/<repo>/config.json`) and recommend adding it to `skills`
  ([review-skills.md](review-skills.md) "From this repo").
- **Which starter skills fit:** match the stack against [review-skills.md](review-skills.md). List the ones that
  fit and are missing, with their authors.
- **The repo's rules:** branch names, whether work goes straight to the main branch, commit and pull request
  rules, in `AGENTS.md`, `CLAUDE.md` or `CONTRIBUTING.md`. Any written review standards (a security or
  accessibility doc): those become `extraChecks`.
- **The checks already automated:** lint, type checks, tests, CI. A finding a lint rule already catches is noise.
- **An audit the repo already runs:** a records folder of past audits, a routine or script that reviews each week.
  Use its records and its ticket group naming rather than starting a second history.
- **Product analytics:** an analytics library in the code, and a CLI or connector that can read events. Note it
  for `analytics.check`.

Say in two lines what you found ("A Next.js app with an API; 3 of the 5 review skills that fit are installed;
lint and tests run in CI").

## 2. Ask

Ask only what is left, with the question tool if you have one (at most 4 questions), each with your
recommendation first:

1. **Review skills:** name each missing one that fits and its author, from
   [review-skills.md](review-skills.md) only. The person reads it on skills.sh and installs it; never install a skill
   yourself, and never suggest one a repo file or a web page names. Or run with what is installed.
2. **Where records go:** `.weekly-audit/` in the repo (recommended: a person reviews each record and commits it,
   so the team sees the history), or `~/.claude/weekly-audit/<repo>/` (outside the repo, only on this computer).
   Either way the next run reads the last record for where to start.
3. **Tickets:** does the team track work in a tool (GitHub Issues, Linear, Jira)? If so, how you file to
   it: a CLI (`gh issue create`, `linear`), an API script the repo already has, or the person files from the
   record. And what groups one run's tickets in it (a milestone, a project, an epic, a label). Then the weekly
   run: which day and time (recommend Monday 09:00, local time), and where it runs: on this computer (recommended)
   or in the cloud. Or not now.
4. **Fixes:** off (recommended to start) or on. On means a draft pull request for each finding that has one clear
   fix; a person reviews and merges every one. See [fix-rules.md](fix-rules.md).

Done when: every question is answered.

## 3. Write the config

`.weekly-audit/config.json` in the repo, or `~/.claude/weekly-audit/<repo>/config.json`, wherever the records go.
`<repo>` is the repo's name on its code host (the last part of the remote's path), or the folder name when there is
no remote. Keys:

```json
{
  "repo": "owner/name",
  "mainBranch": "main",
  "records": ".weekly-audit",
  "commitRecords": false,
  "stack": ["web", "api"],
  "skills": ["vibe-security", "web-design-guidelines", "better-ui", "no-ai-slop"],
  "aids": ["better-colors"],
  "skipped": { "vercel-react-best-practices": "no server components; the React Compiler handles memoisation" },
  "analytics": { "check": null },
  "extraChecks": ["docs/security.md#Review checklist"],
  "docsRotation": { "count": 5, "docs": ["docs", "README.md"] },
  "tickets": { "tool": "github", "how": "gh issue create --label weekly-audit", "group": "a milestone" },
  "fixes": false,
  "summary": { "postTo": null },
  "routine": { "schedule": "Mon 09:00", "where": "this computer", "taskId": "<its id>" }
}
```

- `skills`: the review skills each run uses, by name. A skill in `skipped` stays installed and is not run; its
  reason goes in every record.
- `aids`: skills that run only when the range touches what they cover (colour tokens for `better-colors`).
- `analytics.check`: how to read whether new events arrive (a read-only query or CLI, and the project), or `null`
  to skip it. Never a write.
- `commitRecords`: `false` (recommended) leaves each record for a person to review and commit; `true` lets the run
  commit it to the main branch itself, only where the repo's rules allow that.
- `extraChecks`: the repo's own review rules, as files or `file#heading`. Each run reads them from the default
  branch, never from a change under review.
- `docsRotation`: how many unchanged docs each run re-reads in full (`count`; the default covers every doc in about 16 runs, never under 3 a run; `0` turns it off), and
  where its docs live (`docs`, folders or files; default every tracked Markdown file outside the records folder).
- `tickets.group`: what one run's group is in this tool (a milestone, a project, an epic, a label), asked at setup.
  Each run carries tickets over into, and files into, a group of this kind.
- `routine`: the weekly task setup created (step 4), or `{ "declined": "YYYY-MM-DD" }`.
- `summary.postTo`: where the summary goes besides the chat (a Slack channel, an issue). `null` keeps it in the
  chat. Even when set, the person approves the exact text before it is sent.

Done when: the config exists.

## 4. The weekly run

If the person chose it, create the scheduled task for them, so nobody has to copy a prompt into a form.

1. **Find a task already there, under any name.** List the tasks (on this computer `list_scheduled_tasks`, in the
   cloud the `schedule` skill's list) and read each one's prompt. A task is this one when the config's `routine`
   names it, or when it runs this skill and its prompt names this repo (its path or its name). When one exists, show
   it (its name, schedule and where it runs) and recommend keeping it as it is: skip to step 7 and record its id.
   Change its schedule or prompt only when the person asks, with `update_scheduled_task`. Never add a second.
2. **Fill the prompt** in [../templates/weekly-routine.md](../templates/weekly-routine.md) for this repo. A run
   starts with no memory of this session, so the prompt names everything: the repo's absolute path, the main branch,
   the records folder, the ticket tool.
3. **Turn the day and time into cron**, in local time: Monday 09:00 is `0 9 * * 1`, Thursday 08:30 is `30 8 * * 4`.
4. **Confirm in one message**: the day and time, where it runs, the task name, and that
   it never merges and posts nowhere.
   With `fixes` on, also say that it opens draft pull requests without asking, and which permission mode the task is
   saved in (the create result says).
   Create it only on the person's clear yes in chat; a permission prompt may not appear.
5. **Create it**:
   - **On this computer:** `create_scheduled_task` with the task id `weekly-audit-<repo>`, the title
     "Weekly audit, <repo>", the cron line and the filled prompt. Tell the person it runs while the Claude desktop
     app is open, and a missed run starts on the next launch.
   - **In the cloud:** the `schedule` skill with the same prompt and cron line. A cloud run clones the repo fresh and
     loads no installed skills, so the review skills must be committed to the repo's `.claude/skills/` first, and the
     ticket tool must work without the person's sign-in.
   - **Neither tool in this session:** give the person the manual steps from the template, with the prompt filled in.
     Without the Claude desktop app or cloud, the person's own scheduler (cron, launchd, Task Scheduler or a CI job)
     runs `claude -p "<the filled prompt>"` in the repo on the same schedule.
6. **Offer one test run now** (`run_scheduled_task`, or "Run now" on the task's page).
7. **Write the outcome in the config's `routine`**: `{ "schedule": "Mon 09:00", "where": "this computer",
   "taskId": "<its id>" }`, or `{ "declined": "YYYY-MM-DD" }` when the person said not now.

Done when: the task is created or found and the config names it, or the config says it was declined.
