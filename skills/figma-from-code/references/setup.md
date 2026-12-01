# Setup

Once per repo. It works for any Figma file that mirrors the app: one this skill built, or one a team drew by hand.
After a build, skip every question the build already answered. The repo parts go on a branch and a pull request like any other change, in the **record repo**: the product
repo, or another repo the person owns when the product repo is read only for you.

## 1. Look, then ask

Look first: the product type, the screen files (the router), the shared components and token files, the fonts, the
main branch name. Say in two lines what you found. Then ask only what is left, with the question tool if you have one
(at most 4 questions a round), each with your recommendation first:

1. **The Figma file**: its URL. Then read it (a read-only `use_figma` call that lists pages, sections and top-level
   frames) and propose which pages mirror the app: screens, design system, deck. Ask the person to confirm.
2. **Is Figma up to date today?** If yes, the current commit becomes the first sync. If not, ask from which commit or date
   it was drawn, or record today and let the first check list everything since.
3. **Tickets**: does the team track work in a ticket tool (Jira, Linear, GitHub Issues...)? If so, how you
   file to it (a CLI, an API script, or the person files them from your list).
4. **The weekly drift check**: which day and time (recommend Monday 10:00, local time), and where it runs: on this
   computer (recommended) or in the cloud. Or not now.
5. **Read-only product** (ask only when you cannot push to the product repo): which repo holds the record (recommend
   one the person already syncs), and how the product snapshot refreshes: `git fetch` in a read-only clone, or, when
   git cannot reach it, the code host's archive for a commit through the person's signed-in browser.

Then run the font check: every font family the code uses, each style tested with `figma.loadFontAsync` in
`use_figma`. For each one that fails, tell the person what they need before any redraw
([font-problem.md](font-problem.md)): the font installed, and either the Claude in Chrome extension with their OK to
use a Figma tab and Figma signed in in that Chrome, or the font swap plugin run from the Figma desktop app. Write the result in the repo's Figma guide (step 5).

Done when: every question is answered and the font check has a result.

## 2. The diff script

1. Copy this skill's [scripts/figma-diff.js](../scripts/figma-diff.js) into the record repo's scripts folder (for example
   `scripts/figma-diff.js`). It needs only git and Node 18 or newer on the computer that runs the check, so it works
   for an app in any language (Swift, Kotlin, Flutter): the app itself never loads it. Its example config lists
   screen patterns for common stacks.
2. Copy [scripts/figma-sync.config.example.js](../scripts/figma-sync.config.example.js) to the record repo's root as
   `figma-sync.config.js`, and fill it from the code and the Figma file you read:
   - `uiFile`: a regex for the UI files in this repo's language (`.tsx` by default; the example lists others). The
     diff stops with a message when no file under `uiPaths` matches it.
   - `uiPaths`: the folders that hold screens, components and tokens (plain folders, not globs).
   - `routeFiles`: how to list screen files, so a new screen with no Figma section is caught.
   - `ignore`: developer labs, tests, layout files.
   - `rules`: one per Figma section, `[regex, [section names]]`, using the **section names that exist in the file**.
     The first match wins, so put narrow rules above broad ones. When the file has one page per area, name the pages
     instead: tidy passes rename group sections, but page names stay.
   - `designSystem`: the name of the design system section or page, with a rule that sends shared components and token
     files to it.
   - `overlays`: full screens with no route (offline, update required, lock, splash) and a regex for each one's frame
     name.
   - `record`: for a read-only product, a name of its own (for example `figma-sync.web.json`, with the config as
     `figma-sync.web.config.js`), so it sits beside the record repo's own sync.
3. Run it. For a read-only product, run it from inside the product snapshot with
   `--config <path to the config in the record repo>`: it diffs the snapshot and reads and writes only the record
   repo. Every screen file should map to a section or be ignored on purpose. Fix the rules until "screens with no
   Figma section" lists only screens Figma really lacks; those become the first gaps.
4. If the record repo has a test runner, add a test for the config's rules (the shape is in
   [scripts/figma-diff.test.js](../scripts/figma-diff.test.js); run it with `node --test path/to/*.test.js`).
5. Add a package script if the repo uses them: `"figma:diff": "node scripts/figma-diff.js"`.

**A snapshot with no git history** (an archive per commit): keep it in a local folder that is its own git repo. Each
refresh deletes the old files (keep `.git`, so removed files show), unzips the new archive there and commits with
the product commit in the message. The diff then runs in that folder.

## 3. The record

`node scripts/figma-diff.js --mark` (with `--to <commit>` for an older sync point). That writes `figma-sync.json` with
the commit and the date. For a read-only product, add `--config`; for a snapshot repo, also
`--note "snapshot of <product commit>"`, so the record names the product's own commit.

## 4. The routine

- **Once per release:** add a step to the release checklist: run `/figma-from-code`, redraw what changed, mark the
  sync.
- **Weekly:** if the person chose it, create the drift check for them, so nobody has to copy a prompt into a form.

1. **Find a task already there, under any name.** List the tasks (on this computer `list_scheduled_tasks`, in the
   cloud the `schedule` skill's list) and read each one's prompt. A task is this one when the sync record's
   `weeklyCheck` names it, or when it runs this skill (or `figma-sync`, its old name) and its prompt names this repo
   (its path or its name). When one exists, show it (its name, schedule and where it runs) and recommend keeping it
   as it is: skip to step 7 and record its id. Change its schedule or prompt only when the person asks, with
   `update_scheduled_task`. Never add a second.
2. **Fill the prompt** in [../templates/drift-check-routine.md](../templates/drift-check-routine.md) for this repo.
   A run starts with no memory of this session, so the prompt names everything: the repo's absolute path, the main
   branch, the Figma URL, where the record lives, the ticket tool.
3. **Turn the day and time into cron**, in local time: Monday 10:00 is `0 10 * * 1`, Thursday 09:30 is `30 9 * * 4`.
4. **Confirm in one message**: the day and time, where it runs, the task name, and that it changes nothing until the
   person picks. Create it only on their clear yes in chat; a permission prompt may not appear.
5. **Create it**:
   - **On this computer:** `create_scheduled_task` with the task id `figma-drift-<repo>`, the title
     "Figma drift check, <product>", the cron line and the filled prompt. Tell the person it runs while the Claude
     desktop app is open, and a missed run starts on the next launch.
   - **In the cloud:** the `schedule` skill with the same prompt and cron line. A cloud run clones the repo fresh and
     loads no installed skills, so this skill must be committed to the repo's `.claude/skills/` first. It cannot use
     the person's Chrome, so it reports a font swap but cannot do it.
   - **Neither tool in this session:** give the person the manual steps from the template, with the prompt filled in.
     Without any Claude scheduler, any scheduler they already use (cron, a CI job) can run the code side every week
     (`node scripts/figma-diff.js --to origin/<main branch> --json`) and file a ticket in the team's tool when it lists
     anything; the
     Figma checks and the redraw then run when the person starts this skill with `check`.
6. **Offer one test run now** (`run_scheduled_task`, or "Run now" on the task's page).
7. **Write the outcome in the sync record** as `weeklyCheck`, on the setup branch:
   `{ "schedule": "Mon 10:00", "where": "this computer", "taskId": "<its id>" }`, or
   `{ "declined": "YYYY-MM-DD" }` when the person said not now. `--mark` keeps this field.

Done when: the drift check is created or found and the record names it, or the record says it was declined.

## 5. Write it down

Write the guide where the repo keeps its docs (`docs/figma.md` when it has no convention), and put its path in the
config as `guide`, so every later run finds it. The guide is where the runs' facts live; the scheduled task's prompt
only points to it. A fact kept only in a prompt is lost when the task is recreated, and nobody else can read it. So
put in the guide everything a run needs that is particular to this repo: the Figma file and its page, collection and
mode ids, any exception to the file rules, how tickets are filed (the commands, the fields, the names), what to renew
when access fails, and each lesson a run learns. When a run learns something, it goes in the guide, not the prompt.

A short guide in the record repo's docs: where the Figma pages are, where the build notes (the registry of Figma ids,
the map) live, where the product snapshot lives and how it refreshes, which fonts need the Chrome swap, when and where the weekly check runs, how the pages stay in step, and the rule for designers (the mirror shows
the product as shipped; comment freely; try ideas on a Proposals page; an idea reaches the mirror only after it ships
in code). One line in the team's principles points to it.
