# Sync and check

The Figma pages mirror the app **as shipped**, and the code is the source. Find where Figma is behind, ask what to
update, redraw it, and record the sync.

The scope comes from the argument: no argument is every change since the last sync; a PR number or a branch is only
that change; `check` is the weekly drift check, steps 1 to 3 only, and nothing changes until the person picks.

**More than one mirror** (an app and its web version, each with its own record and config): one run covers every
record. Their gaps go in one numbered list and under one ticket parent, each item naming its mirror, and each record
is marked on its own (step 5).

**The person's checkout stays as it is.** Read the latest code with `git fetch` and `--to origin/<main branch>`, even
when the checkout is behind; never pull, switch branches or commit in it. Work that writes (step 5) goes in a worktree
of its own.

## 1. Find the code gaps

1. `git fetch`, then from the repo root: `node <the repo's figma-diff.js> --to origin/<main branch>` (add `--json` for
   the routine). For a PR, keep only the files it changes (`git diff --name-only origin/<main branch>...<its head>`,
   which works on any code host). Find its head with the host's CLI (`gh`, `glab`) or by fetching its ref
   (`refs/pull/<n>/head` on GitHub, `refs/merge-requests/<n>/head` on GitLab), which also covers a pull request from a
   fork; or ask. For a branch, use `--to origin/<branch>`.
   **Read-only product:** refresh the snapshot first, the way setup recorded (a `git fetch`, or the archive for the
   latest commit committed into the snapshot repo), then run the diff from inside the snapshot with
   `--config <the record repo's config>` (drop `--to` for a snapshot repo). If the refresh fails on access (an expired
   or narrowed token, a lost sign-in), say so in the record and the reply with what the person must renew, and still
   run the Figma checks for that mirror.
   **No diff script on the main branch yet** (setup's pull request is still open): reply in one line that the check
   is not on the main branch yet, file nothing, and stop.
2. For each listed section, read the commits on its files (`git log`, `git show`) and write one line: what a person now
   sees differently. A change with nothing to see (motion only, analytics, a rename, a refactor) is **not a gap**:
   name it and say why.
3. Each **unmapped file** or **screen with no section** is a gap too: a new screen Figma may lack, or a rule missing
   from `figma-sync.config.js`.
4. Read the Figma frames for each gap (a read-only `use_figma` call, or `get_screenshot`). A frame already drawn from the
   current code is **up to date**.

Done when: every listed section and file is one of gap (with its frames and states), up to date, or not a gap (with why).

## 2. Check the file's own rules

Read-only `use_figma` calls, one page per call, following [file-rules.md](file-rules.md): every
expected section and full-screen overlay exists, themes are set only where allowed, no helper layers, no text left in
a font stand-in, nothing overlapping. Each violation is a gap.

Done when: every rule in that file has a result.

## 3. Plan and ask

Give each gap a short plan: what changed for a person, which frames and states to redraw (every theme), any component
to add or change, and a size (S: one frame or a fix, M: a section, L: several sections or a new flow). Group gaps that
belong to one flow.

If the team tracks work in a ticket tool (setup recorded which), create this run's own parent first, then one ticket
per item under it: never a previous run's parent or a standing one. Each ticket names the section or flow and what
drifted, and holds the plan. Reply with the numbered list and ask: "Which should I update? Numbers, 'all' or 'none'." When the person ran this
by hand to sync, ask only about a gap that needs a design decision and build the rest.

**In check mode, stop here and wait.** A clean run files nothing and says "Figma is up to date".

Done when: the person has picked, or the run was clean.

## 4. Build what was picked

1. **Fonts.** Setup recorded which fonts the Figma tool cannot load (or test each family now with
   `figma.loadFontAsync` in `use_figma`). If any failed, ask the person for their Chrome with the Figma file open,
   write down each text style's brand font and style, then switch the styles to the Inter stand-in
   ([font-problem.md](font-problem.md)). With two mirrors, switch only the styles of the mirror being redrawn.
2. Brief one build agent per item, **one at a time** (two writers on one file corrupt work). Use the build notes the
   repo keeps (its brief, its registry of Figma ids, its helper code) and fall back to
   [templates/batch-brief.md](../templates/batch-brief.md): the commits to read for exact copy, the frames and their
   ids. Every state in every theme; every word from the code. Match the patterns already on the page. A cheaper model
   builds; you review.
3. Review each result yourself: `get_screenshot` of every changed frame in every theme, and the running product where
   the screen is reachable; a mirror of a product you cannot run here is reviewed against its code. Check the copy word
   for word against the code.
4. Switch the text styles back to the brand font you wrote down, and edit any text the tool could not write.
5. **Tickets:** comment on each picked ticket with what changed (sections, frame counts) and close it. Close the parent
   when every ticket under it is closed. An item the person declines is cancelled with their reason; an item not
   picked stays open.

Done when: every picked gap is drawn and reviewed, and no text is left in the stand-in.

## 5. Record the sync

- **Every gap drawn:** in a worktree of its own, on a new branch from `origin/<main branch>`,
  `node <figma-diff.js> --to origin/<main branch> --mark`, commit `figma-sync.json`, and open a pull request. Remove
  that worktree once the pull request is merged: it is a one-off. Read-only product: the same flags as the diff, plus `--note "snapshot of <product commit>"`
  for a snapshot repo; the branch and pull request are in the record repo.
- **A gap left open:** leave the record alone. A mark would hide the gap from the next check. List what is left.
- **Two mirrors:** mark each record only when every gap of its own mirror is drawn.

Report: what changed in Figma, what was up to date or not a gap, and whether the sync is marked.
Anything this run learned that is particular to the repo (an id, an exception, a ticket rule) goes in the repo's
Figma guide ([setup.md](setup.md) step 5), never only in the scheduled task's prompt.

**No weekly check yet:** when this was a run by hand and the record has no `weeklyCheck`, look for an existing task
first ([setup.md](setup.md) step 4, item 1). If one exists, offer only to record its id in the record. If none does,
recommend one in a line and, if the person agrees, create it. A `declined` date means they said no: leave it.