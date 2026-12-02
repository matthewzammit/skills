# Delta pass (`since-last`)

A smaller pass over what changed since the last pass. It is built to spend tokens where the code moved and never
read the same unchanged code twice, while still catching the flaws that come from new code meeting old code.

## The ledger: `<records>/areas.json`

A full pass writes it at its close (step 8), and every delta pass updates it. It holds the areas of the map, so a
delta pass reuses the map instead of building a new one.

```json
{
  "lastFullPass": { "pass": 1, "commit": "<full sha>", "date": "2026-12-01" },
  "lastRun": { "commit": "<full sha>", "date": "2026-12-08", "kind": "delta" },
  "ignore": [".claude/", "plans/", "scripts/"],
  "areas": [
    {
      "name": "session and sign-in",
      "paths": ["src/auth/", "src/lib/session*.ts"],
      "risk": "high",
      "why": "owns the session; trust boundary for sign-in links; invariant 1",
      "lastFullRead": { "commit": "<full sha>", "date": "2026-12-01" },
      "guards": ["src/auth/refresh.ts:88"],
      "invariants": ["a token is never stored after sign-out (src/auth/session.ts:120)"]
    }
  ]
}
```

- **Areas** come from the map: one per state owner or trust boundary that matters, plus the folders around them.
  Aim for 5 to 15 areas. Every source file should belong to one; generated and vendored code belong to none.
- **risk**: `high` when the area holds a trust boundary, a state owner, secrets or one of the hidden invariants;
  `low` for code with no state and no outside input; `medium` otherwise.
- **ignore**: paths that are not attack surface in this repo (agent tooling, plans, build scripts). Docs, images,
  tests and lock files are always ignored. Config the app ships (`app.json`, CI workflows) stays in.
- **guards**: for every DROPPED finding, the file:line of the guard that stops it. When that file changes, the
  finding comes back for a check, so a fix that someone undoes later is caught.

## How each area is routed

`node <this skill>/scripts/area-plan.js --records <records>` reads the ledger and git, and routes each area:

| Route | When | What is read |
|---|---|---|
| skip | Nothing in the area changed, and no guard in it changed | Nothing. |
| delta | A small change | The changed lines, the functions around them, and everything that calls them or that they call, across areas. |
| full | A lot changed: a quarter of the area, 400 lines, or a tenth of a high-risk area | The whole area, old code included, against the map and its invariants. |

Two limits keep the cost down:

- **Recently read:** an area read in full in the last 28 days is not read in full again unless half of it changed.
  Its changes still get a delta read.
- **Budget:** at most 2 full areas a run (the config's `deltaBudget`), riskiest and most changed first. The rest get
  a delta read and are marked "full read deferred", so the next run takes them first.

Changed files that belong to no area are **unmapped**. Read them like a delta, then add them to an area (or a new
one) in the ledger. A new trust boundary or state owner is a new high-risk area, read in full.

## What a delta pass always does, whatever the routes

- **Open findings:** check each open finding from the last pass and the last delta: fixed (with the commit), still
  open, or worse.
- **Guards:** for each guard the plan says changed, try the dropped finding again with the disprove brief.
- **Invariants:** for each changed line in a high-risk area, ask whether it can make one of the area's invariants
  false.

## The steps

1. Run `date` and `git fetch`. Run the plan script and show its output in two or three lines.
2. One read-only helper per full area (the survey brief, scoped to that area), and one helper for all delta areas
   together (the survey brief, scoped to the changed lines and their neighbours). Fewer, smaller helpers than a full
   pass: often one or two in all.
3. Disprove every candidate, as in a full pass.
4. Write `<records>/pass-<N>/delta-<YYYY-MM-DD>.md` from [../templates/delta-record.md](../templates/delta-record.md),
   where N is the last full pass. It names the range, the routes, the findings and the reminder.
5. Update the ledger: `lastRun`, `lastFullRead` for each area read in full, new guards from dropped findings, new or
   changed areas for unmapped files.
6. File new findings under the open pass's epic (or as the config says), and give the plain summary.

## The full pass reminder

The plan script says when a whole new pass beats more delta passes:

- 90 days since the last full pass;
- 40% of the areas changed a lot since the last full pass;
- 10 files or 1,000 lines belong to no area: the map is out of date.

Add a milestone the script cannot see: a launch, a new service, a change to how sign-in or payments work. When one
holds, end the summary with one line: "A full pass is due: <reason>. Run `/adversarial-audit` when you can." Never
start a full pass from a scheduled run.
