---
name: figma-from-code
description: Figma copy of a mobile or web app, built from its code and kept in step with it - rebuilds every screen in light and dark with its states, responsive web views, a design system of components and variables and an optional brand deck in reviewed batches, then redraws what changed after a release or a merged change and runs a weekly drift check that asks before it changes anything. Works on a Figma file it built or one a team drew by hand. Use when someone wants their app mirrored, rebuilt or documented in Figma from the codebase, asks whether Figma is up to date, wants Figma updated after interface changes, wants a drift check scheduled, or wants the mirror moved onto the design team's component library.
argument-hint: "[build | setup | check | adopt-library | a PR number | a branch]"
---

# Figma from code

One Figma copy of the app, built from its code and kept in step with it. The code is the source; the mirror pages show
the product **as shipped**.

Talk to the person in short, plain sentences. Give a recommendation, not a survey. Never ask what the repo or Figma
can answer. Ask the rest together.

## Pick the mode

Take the mode from `$ARGUMENTS`. With no argument, look for the **sync record**: `figma-sync.json` beside
`figma-sync.config.js`, in this repo, or for a read-only product in the record repo the person names. The config's
`guide` holds the path of the repo's Figma guide, where everything particular to this repo lives.

| Argument | Or with no argument, when | Mode | Follow |
|---|---|---|---|
| `build` | no sync record, and no Figma copy yet | Build the first copy, then set up keeping it updated | [references/build.md](references/build.md) |
| `setup` | no sync record, and a Figma copy already exists | Connect that file: the record, the diff, the weekly check | [references/setup.md](references/setup.md) |
| none, a PR number or a branch | a sync record exists | Redraw what changed and mark the sync | [references/sync.md](references/sync.md) |
| `check` | | The weekly drift check: find and plan the gaps, ask, change nothing until the person picks | [references/sync.md](references/sync.md) |
| `adopt-library` | | Move the mirror onto the design team's component library | [references/adopt-a-library.md](references/adopt-a-library.md) |

With no argument, no record, and no sign of a Figma copy in the repo's docs, ask: build a new copy, or connect the
file you have. A routine prompt that names `figma-sync` (this skill's old name) means this skill.

Done when: the mode is picked and its file is read.

## Rules for every mode

- **Build rules:** read [references/build-rules.md](references/build-rules.md) once before the first Figma write.
  Load Figma's `figma-use` skill before any `use_figma` call.
- **One writer per file:** one agent writes to a Figma file at a time. Two at once corrupt each other's work.
- **Fonts:** the Figma tool loads only the fonts on Figma's servers. Test every font family the code uses with
  `figma.loadFontAsync` in `use_figma` before anything is drawn. For each one that fails, follow
  [references/font-problem.md](references/font-problem.md).
- **The sync record** holds the last commit Figma matches and the weekly check. Setup makes it with
  [scripts/figma-diff.js](scripts/figma-diff.js) and a config; every finished redraw marks it.
- **For designers:** comment freely on the mirror pages; try ideas on a Proposals page. An idea reaches the mirror
  only after it ships in code.
