# Fix, only after a yes

## One ticket, one pull request

Work the Top 5 order, one ticket at a time. Each fix gets its own branch and worktree, cut from the newest main
branch after the previous one merges, so no PR is built on another that may change. When two tickets cannot work
apart (the second needs the first's code), they share one PR and its body says why.

Before each PR: the repo's own checks for the changed files, a sibling test that fails without the fix and passes
with it, and the check in the running app the repo asks for (both themes, the screens the fix touches). Move the
ticket as the repo's rules say.

## Which model does what

- The strong model plans each fix and tests it: it knows the finding, the trigger and the guard that was missing.
- A cheaper model may build a fix that is small and low risk. Anything touching sign-in, sessions, tokens, stored
  data, access checks, links or pushes stays with the strong model.
- The strong model reviews every diff against the trigger: does the exact sequence from the report now fail safe?

## Structural items

A structural fix (new keys for a cache, a change to how state is owned) usually hides product decisions: how long
to keep something, what a person sees while it changes, what to do with data already stored in the old shape. Ask
them first, together, as numbered questions with 2 or 3 options and a pick, so the person can answer in one line
("1A 2A"). Write the plan with the answers before any code.

## Working unattended

When the person leaves the run going (overnight), they cannot answer. Then:

- make the informed choice, write it and the reason in the record and the PR body, and keep going;
- never merge, release, post or delete;
- end with one summary: every PR opened, what each fixes, what was checked, and every choice made for the person.

## Machine load

A long pass with helpers, builds, tests and a simulator can freeze the machine, and other agent sessions may share
it. Run one heavy job at a time (a full test run, a native build), cap test workers, use one device, and stop
helpers you no longer need. After a crash, check the worktree first: what was committed, what was not, and run the
checks again before going on.

## Look around the fix

A fix changes who owns a piece of state or when it is read. Re-read the code next to it with the same question the
finding asked: one pass's late fix found a background warm-up that still followed the old owner.

## Handing off to code-quality-review

If `code-quality-review` is installed and the person prefers it, hand it the pass's tickets as picked units: it
builds them with cheaper helpers, reviews every diff and checks each in the app. This skill then only records the
PRs against the findings.
