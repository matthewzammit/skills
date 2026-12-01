# Setup

Once per repo, per person (transcripts live on each person's machine, so the config does too).

## 1. Look

Find out, without asking:

- **The repo and main branch:** `gh repo view --json nameWithOwner,defaultBranchRef,visibility`. Public repos pay
  nothing for standard runners; say so later instead of counting money.
- **CI:** `.github/workflows/*.yml`, and which workflows ran on pushes to the main branch last week
  (`node ${CLAUDE_SKILL_DIR}/scripts/ci-runs.js --days 7 --no-jobs --out $OUT/ci.json`). The ones that check code
  are CI; announce, release and deploy workflows are not. When none ran on a push, it takes the ones that ran in a
  merge queue or on pull requests. When the remote is not on GitHub or `gh` is not signed in, skip this: CI is
  "not checked", and hooks and agent time still work.
- **Hooks:** `node ${CLAUDE_SKILL_DIR}/scripts/repo-checks.js`.
- **A verify step:** a skill, script or make target that checks a change end to end (`repo-checks.js` lists
  candidates under "verify step candidates"), and whether the commits carry a stamp trailer (`Verified:`). Put the
  verify command in the config's `verification.commands`.
- **The gate commands** people and agents run before a push: `package.json` scripts such as `validate`, `check`,
  `verify`, `precommit`; a target in a `Makefile`, `justfile` or `Taskfile.yml`; a Cargo alias in
  `.cargo/config.toml` or `cargo test` and `cargo clippy`; a Gradle task (`./gradlew check`); a `tox.ini` or
  `noxfile.py` session; the hooks in `.pre-commit-config.yaml` (`pre-commit run --all-files`); or what the pre-push
  hook runs.
- **Transcripts:** `ls ~/.claude/projects | grep <repo folder name>`. Claude Code names each folder after the
  working directory, so each worktree has its own. Note the text they share (usually the repo's folder name).
- **Add-ons:** **mobile** when the repo builds an iOS or Android app (an `ios/` or `android/` folder, `app.json`
  for Expo, `pubspec.yaml`, an `.xcodeproj`); **web** when it runs a dev server or browser tests (`next`, `vite`,
  `nuxt`, `astro`, `remix`, Playwright or Cypress config). A repo can have both.
- **Repo helpers** that agents use to drive the app: scripts named like `sim`, `shot`, `screenshot`, `reload`,
  `qa`, `e2e`, `dev`. Grep the last week's commands for them: `node ${CLAUDE_SKILL_DIR}/scripts/transcripts.js --days 7 --out $OUT/calls.json`
  then the "top command shapes" in `metrics.js`.

Say in two lines what you found ("A Next.js app, CI is one workflow `test.yml`, a husky pre-commit runs lint-staged,
41 Claude Code sessions last week across 3 worktrees").

## 2. Ask

Ask only what is left, with the question tool if you have one (at most 4 questions), each with your
recommendation first:

1. **Where records go:** `.dev-loop-audit/` in the repo, git-ignored (recommended: it stays beside the code), or
   `~/.claude/dev-loop-audit/<repo>/`, where `<repo>` is the repo's name on its code host (the last part of the
   remote's path), or the folder name when there is no remote (outside the repo: nothing to ignore, and a scheduled
   run never dirties the checkout).
2. **Tickets:** does the team track work in a tool (GitHub Issues, Linear, Jira)? If so, how you file to
   it: a CLI (`gh issue create`, `linear`), an API script the repo already has, or the person files from your list.
3. **The weekly run:** which day and time (recommend Monday 09:00, local time), and where it runs: on this computer
   (recommended: the transcripts are here) or in the cloud (CI only). Or not now.
4. Only if unclear from step 1: which workflows count as CI, or which commands are the gate.

Done when: every question is answered.

## 3. Write the config

`<records>/config.json`. With records in `.dev-loop-audit/`, add `.dev-loop-audit/` to `.gitignore` (on a branch with a pull
request, like any change). Keys:

```json
{
  "repo": "owner/name",
  "mainBranch": "main",
  "records": ".dev-loop-audit",
  "addons": ["web"],
  "transcripts": { "match": ["my-app"] },
  "ci": { "workflows": ["CI"] },
  "gate": { "commands": ["npm run (-s )?validate\\b"] },
  "screenReads": "\\.(png|jpe?g)$",
  "untilMissPattern": "timed out|no match|not seen|gave up",
  "pastFixes": [{ "name": "cache the dependency install", "at": "2026-10-21T14:05:00Z" }],
  "tags": [
    { "pattern": "npm run (-s )?shot\\b", "tags": ["screenshot"] },
    { "pattern": "npm run (-s )?dev:up\\b", "tags": ["helper", "helper_start"] }
  ],
  "verification": { "trailer": "Verified", "commands": ["npm run verify\\b"] },
  "tickets": { "tool": "github", "how": "gh issue create --label dev-loop-audit" },
  "routine": { "schedule": "Mon 09:00", "where": "this computer", "taskId": "<its id>" }
}
```

- `transcripts.match`: texts that the `~/.claude/projects` folder names contain. Without it the script takes the
  folders of the repo's current worktrees, which misses worktrees already deleted.
- `ci.workflows`: workflow names (as GitHub shows them) that check code. Without it the script guesses.
- `gate.commands`: regexes for the gate commands, so their times are measured. Outside Node, for example
  `["make (check|test)\\b", "\\./gradlew check\\b", "cargo (test|clippy)\\b", "pre-commit run\\b"]`.
- `screenReads`: which image reads count as the agent looking at the app (default: any png or jpg). Narrow it when
  agents also read design images or other pictures.
- `untilMissPattern`: a regex (case-insensitive) over the output of an `--until` wait that means it missed. The
  default is shown.
- `pastFixes`: fixes already merged, with the time they landed. CI speed is split at each one inside the window, so
  the median does not mix runs from before and after a fix. `--since-fix <ISO time>` on `ci-runs.js` or `metrics.js`
  does the same for one run.
- `verification` (optional; every key too): `trailer` is the commit trailer that says how a commit was checked
  (default `Verified`; `Verified: none` counts as unchecked). `agentPattern` is a regex over a commit message that
  marks an AI agent's commit (default: a Co-Authored-By or generated-with line that names a known agent).
  `freePaths` are globs (`**` any depth, `*` one segment; default `["**/*.md", "docs/**"]`) for files that need no
  proof: a commit whose every changed file matches, and every merge commit, is counted as free, apart from verified,
  none and unstamped, and left out of the verified share. A repo adds its own globs (a release commit that only
  touches version files: `app.json`). A glob matches whole files only, never "only the version line changed".
  `commands` are regexes for the repo's end-to-end verify command, so its runs are tagged `verify` and timed
  (`verify_median_s`). A config without the key works as before; the verification numbers that need no config still
  appear. See [checks-verification.md](checks-verification.md).
- `routine`: the weekly task setup created (step 4), or `{ "declined": "YYYY-MM-DD" }`.
- `tags`: the repo's own helpers, as regexes over Bash commands, with the tags they add. The tags the metrics use:
  `screenshot` (takes a picture of the app), `screen_seen` (the agent sees the app), `input` (taps or clicks it),
  `helper` (a repo script for checking), `helper_start` (a helper that starts something: counts setup as cold when
  it runs over 2 minutes; if it prints "ready in N s", setup takes N),
  `qa` (any other call that belongs to checking the app). Any other tag is counted under its own name.

Run the four commands from SKILL.md step 3 once and read `metrics.txt`: the sessions, inputs and gate numbers should look right
for the repo. Fix the config until they do.

Done when: the four scripts run clean with the config, and the person has seen the first numbers.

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
   it changes no code until the person picks.
   Create it only on the person's clear yes in chat; a permission prompt may not appear.
5. **Create it**:
   - **On this computer:** `create_scheduled_task` with the task id `dev-loop-audit-<repo>`, the title
     "Dev loop audit, <repo>", the cron line and the filled prompt. Tell the person it runs while the Claude desktop
     app is open, and a missed run starts on the next launch.
   - **In the cloud:** the `schedule` skill with the same prompt and cron line. A cloud run has a fresh clone and none of
     the transcripts, so it measures CI only: say so before creating it. It loads no installed skills, so this skill
     must be committed to the repo's `.claude/skills/` first.
   - **Neither tool in this session:** give the person the manual steps from the template, with the prompt filled in.
     With no Claude scheduler at all, the person's own scheduler (cron, launchd, Task Scheduler or a CI job) runs
     `claude -p "<the filled prompt>"` in the repo on the same schedule. Such a run cannot wait for picks: it writes
     the report and the proposals, and the person picks in a later session.
6. **Offer one test run now** (`run_scheduled_task`, or "Run now" on the task's page).
7. **Write the outcome in the config's `routine`**: `{ "schedule": "Mon 09:00", "where": "this computer",
   "taskId": "<its id>" }`, or `{ "declined": "YYYY-MM-DD" }` when the person said not now.

Done when: the task is created or found and the config names it, or the config says it was declined.
