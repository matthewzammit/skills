# Weekly Figma drift check

A scheduled task that runs `figma-from-code` in check mode once a week. It finds the gaps, plans each one, asks which to
update, and waits. **It changes nothing until you pick.** You answer in the same session, and it builds only what you
picked.

## Schedule it

Setup creates it for you when you say yes ([../references/setup.md](../references/setup.md), step 4). These are the
steps by hand, for when that cannot run.

**On your computer** (it can use Claude in Chrome for the brand font, and your installed skills): in the Claude desktop
app, open the Code tab, then Scheduled, then New task. Under Advanced settings, turn on "Only on this computer", pick
your repo's folder, set it to Weekly (for example Monday 10:00), paste the prompt below, and create it. It runs while
the app is open and the computer is awake; a missed run starts on the next launch.

**In the cloud** (runs with the laptop closed): `/schedule` in Claude Code, or New task at claude.ai/code/routines.
A cloud run gets a fresh clone of the repo and does not load your installed plugins, so commit the skill to the repo's
`.claude/skills/` folder first. It cannot use your browser, so it can report but not do the brand font swap.

Both are research previews. Check the current docs if a menu has moved.

## The prompt

Fill the `<...>`. Setup passes it to the scheduled task; by hand, paste it as the task's prompt.

```
Run the weekly Figma drift check for <product>: use the figma-from-code skill with the argument "check".

- Repo: <path or repo name>. Main branch: <main>. Figma file: <URL>.
- Read <the repo's Figma guide> on origin/<main> first and follow it: it holds this file's ids, how we file tickets,
  and anything else particular to us. When this prompt and the guide disagree, the guide wins; say so in the reply.
- <If the product repo is read only for us: the record is in <record repo>; refresh the product snapshot at <path>
  first (<git fetch, or the archive for the latest commit>), then diff it with --config <config path>.>
- Read-only until I pick: do not edit the Figma file, change code, commit or push in steps 1 to 3.
- Write the record to <~/.claude/figma-drift/YYYY-MM-DD.md> (use the real date): the range checked, each check with
  its result, and the numbered plan. <In the cloud nothing outside the repo is kept: put the record in the ticket
  parent or the reply instead.>
- <If we use a ticket tool: create this run's parent first, named "Figma drift check, YYYY-MM-DD", then one ticket
  per numbered item under it, with <how we file>. Never reuse a previous week's parent or a standing one.>
- <If the repo mirrors two products (an app and its web version): check both records, one list, one parent, each
  item naming its mirror.>
- Reply with one numbered line per item (what drifted, the Figma section, size S/M/L, its ticket), then ask:
  "Which should I update? Numbers, 'all' or 'none'." Then stop and wait.
- A clean week files nothing and replies "Figma drift check <date>: up to date".
- When I pick: build only those, comment on and close their tickets, then mark each mirror's sync in a worktree of
  its own, with a pull request, only if every item of that mirror was fixed. Never pull or switch branches in my
  checkout. Never merge.
```

Keep this prompt short. A rule or an id particular to your repo goes in the repo's Figma guide, where the team can
read it and the next task finds it.

## Pause or test it

- Run it now from the scheduled task's page ("Run now").
- Pause it by turning the task off.
- Dry run the code side by hand: `node scripts/figma-diff.js --to origin/<main branch>`.
