<p align="center">
  <img src="../../assets/weekly-audit.png" alt="Weekly audit: last week's commits and your installed review skills on the left, your agent in the middle, and on the right one verified list of findings with severity, a decision with options, and what carried over." width="100%">
</p>

# Weekly audit

**Review every change for security, accessibility, design and code quality, every week.** It runs the review skills
you install on everything that changed since the last run, checks each finding against the code, and gives you one
list.

Good review skills already exist. What is missing is the routine around them: which code to review, a record of each
run, findings that do not get lost, and a check that each one is real. This skill is that routine.

## Install

Follow [Install](../../README.md#install-30-seconds) in the main README, and pick weekly-audit when it asks which skills you want. It works in Claude Code,
Cursor, Codex and other agents.

## Then install the review skills

This skill runs other people's review skills, so it is only as good as the ones you install. Setup tells you which
fit your repo; you choose what to install, and it never installs anything by itself. Read each one first: they are
open source. The starter set:

| Skill | What it checks | For |
|---|---|---|
| `vibe-security` | Secrets, access control, auth, deep links, payments | Any |
| `web-design-guidelines` | Accessibility, focus, forms, motion, touch | Web, and the accessibility parts on mobile |
| `vercel-react-native-skills` | React Native and Expo performance and patterns | Mobile |
| `better-ui` | Hit areas, radius, press feedback, polish | Any |
| `better-typography` | Type scale, line height, numbers, truncation | Any |
| `better-colors` | Contrast and palettes | Any |
| `no-ai-slop` | Wording that sounds machine-written | Any |

**From this repo:** add [`adversarial-audit`](../adversarial-audit/) to get its weekly delta pass in the same run: what
can really break or be attacked, in only the code that changed. It needs one full pass first.

Authors and two we dropped (and why) are in
[references/review-skills.md](references/review-skills.md).

## Run it

| You type | When | What happens |
|---|---|---|
| `/weekly-audit setup` | Once per repo | Picks the review skills that fit, asks where records go, how you file tickets, and whether fixes are on. |
| `/weekly-audit` | Every Monday, or any time | Reviews everything since the last run (the first time, the last 7 days). |

When installed as a Claude Code plugin, the command is `/matthewzammit-skills:weekly-audit`.

## What a run does

1. **Scope:** only the commits since the last run. A week with no commits ends in one line.
2. **Review:** one agent per review skill, all at once, on the changed files. A few checks always run, because no
   skill covers them: new routes or endpoints that need an access check, docs for the features that changed, and
   errors that never reach crash reporting. A docs facts pass checks every doc for broken links, missing paths and
   scripts that do not exist. Each run also re-reads some docs that nothing changed, the longest unread first, so a
   guide nobody edits does not drift, and a full round takes about 16 runs.
3. **Check:** it removes duplicates and tries to prove each finding wrong against the code. What does not hold is
   dropped, and the record says why.
4. **Grade and count:** each finding is Important, Nit or Pre-existing (already there before the change, so
   reported apart). The record counts findings at each stage, so a big drop at checking is easy to see. Review rules
   are read from the main branch, so a change cannot edit its own judge.
5. **Decide:** a finding that needs your choice comes with 2 or 3 options and a pick.
6. **Record and tickets:** a dated record in your repo. If you use a tracker, one ticket per finding under a new
   group for the week, and last week's open tickets move into it.
7. **Fixes, only if you turn them on:** a draft pull request for each finding with one clear fix. It checks a
   visible fix on a simulator or in a browser, the bug on the main branch first, then gone on the fix branch. When
   it cannot, the pull request says exactly how to check it. It never merges.
8. **Summary:** progress first, then what needs your decision. It also proposes a rule when last week's audit missed a bug a diff showed, and checks to prune; you approve each.

## Why fixes are off by default

We ran an unattended audit that wrote its own fixes. It shipped six regressions, and every one passed lint, types,
tests, CI and a device check. Most findings worth having need a person's judgement anyway. So the audit reports by
default; when you turn fixes on, each one is a draft that a person reviews, and a `.weekly-audit-off` file stops
them at any time.

## The weekly run

Setup asks which day and time suit you (Monday 09:00 unless you pick another) and creates the scheduled task for
you when you say yes, on your computer in the Claude desktop app or in the cloud. The prompt and the steps by hand
are in [templates/weekly-routine.md](templates/weekly-routine.md).

## What it needs

- Node 18 or newer, for the docs scripts. They have no dependencies and only read.

## Credits

- [Each review skill's authors](references/review-skills.md): the review rules.
- Built from our weekly audit on the [Binderr](https://binderr.com) Wallet app.
