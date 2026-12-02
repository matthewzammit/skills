<p align="center">
  <img src="../../assets/adversarial-audit.png" alt="Adversarial audit: your codebase mapped as built, with its trust boundaries, hidden invariants and four areas, on the left; your agents attack, then disprove; on the right, Security Audit pass 1 with proven findings ranked by blast radius, and how many were confirmed, unverified and dropped." width="100%">
</p>

# Adversarial audit

**What can really break or be attacked?** This skill reads your whole codebase like an attacker and a Staff
engineer at once, and hands back only the few flaws that matter, each one proven. A second agent tries to disprove
every finding before you see it. You get a ranked report, a Top 5 fix order, a plain summary you can share, and,
when you say yes, a ticket per finding and one pull request per fix.

## Which one do I need?

| | [code-quality-review](../code-quality-review/) | adversarial-audit |
|---|---|---|
| **Question** | How do we make this code better? | What can really break or be attacked? |
| **Finds** | Many findings, big and small | Only a few, and each one is serious |
| **Ends with** | Many small PRs | A ranked report, a Top 5 and tickets |
| **When** | Cleanup, once a quarter | Before a launch, at a milestone, or after an auth or data change |

## What it finds

| Area | For example |
|---|---|
| Correctness | A late token refresh that signs you back in after sign-out; a cache filled under one profile and shown under the next; a retry that sends a payment twice. |
| Security and trust | Another user's record reachable by changing an id; a link or push payload used without a check; a secret in a log. |
| Scale | A list read with no page size; one request per row; a cache that never ends; a retry storm with no timeout. |
| Structure | Two sources of truth that drift; one rule that needs edits in eight files; what happens when a service answers half the data. |

It leaves out formatting, naming, "add more tests" and anything no caller can reach.

## How a pass goes

```
agree the pass                          you answer once: findings only or fixes, scope
   |
map the system: entry points, state owners, caches, async flows, trust boundaries
   + the 3 hidden invariants (rules the code needs but never checks)
   |
survey: one read-only agent per area, tracing across files
   |
disprove: a fresh agent tries to prove every finding wrong
   |
report: proven findings, ranked by blast radius, Top 5 fix order, plain summary
   |
file "Security Audit pass N"            after your yes: one ticket per finding
   |
fix one ticket per pull request         only after your yes
```

## Between full passes: the weekly delta pass

A full pass is for a launch or a milestone. In between, a delta pass reads only what changed since the last one, so
the same unchanged code is never read twice:

| An area of your app | What the delta pass does |
|---|---|
| Nothing changed | Skips it. A quiet week costs almost nothing. |
| A small change | Reads the changed lines, and everything that calls them or that they call. |
| A lot changed (a quarter of it, 400 lines, or a tenth of a sign-in or payments area) | Reads the whole area again, old code included, because new code meeting old code is where these flaws live. |
| Read in full in the last 4 weeks | Reads only the changes, unless half of it changed. |
| The guard that stopped an earlier finding changed | Tries that finding again, so a fix that gets undone is caught. |

At most 2 areas are read in full per run; a big week spreads over the next ones. When the changes add up (90 days,
40% of areas changed a lot, or new code the map does not cover), it tells you a new full pass is due.

**Run it weekly.** At the end of the first full pass it offers a weekly run. If you use
[weekly-audit](../weekly-audit/), the delta pass joins that run: one routine, one list. If not, it sets up its own.

## Every finding looks like this

```
[Severity: High] A late refresh can sign you back in
Location: src/auth/session.ts:120-148 (+ refresh.ts:40)
Root cause: the refresh writes its new token without checking the session is still the same one.
Trigger: 1. a refresh starts. 2. the person taps Sign out. 3. the refresh answers and stores its token.
Blast radius: the next launch restores a session the person left. Silent; on a shared phone, the next person is in.
Minimal fix: stamp each session, and drop any answer whose stamp is old.
Verified: CONFIRMED
```

## You stay in control

- It reads code only. It never sends a request to a live system; a probe goes only to a test environment you name.
- It files nothing and changes nothing until you say yes.
- A structural fix asks its decisions first, as numbered questions with a pick, so you can answer in one line.
- Left running overnight, it makes informed choices, writes each one down, and never merges, releases or deletes.

## Install

Follow [Install](../../README.md#install-30-seconds) in the main README, and pick adversarial-audit when it asks.
Best in an agent that can start helper agents (subagents); built in Claude Code.

## Run it

| You type | When | What happens |
|---|---|---|
| `/adversarial-audit setup` | Once per repo | Finds your principles, earlier passes, ticket tool and how fixes ship, and writes a config. |
| `/adversarial-audit` | Before a launch, at a milestone, after an auth or data change | A full pass. |
| `/adversarial-audit since-last` | Weekly, or after a busy week | A delta pass over what changed since the last pass. |
| `/adversarial-audit findings only` | When you only want the report | Stops after the report and the plain summary. |
| `/adversarial-audit fix <ticket>` | Later | Fixes one filed finding as one pull request. |
| `/adversarial-audit resume` | After a break or a summarised context | Picks up from the pass record. |

When installed as a Claude Code plugin, the command is `/matthewzammit-skills:adversarial-audit`.

## What it costs

A few hours of agent time for a mid-size app: one map, four surveys and one disprove pass. On the app it was built
from, the first pass found 9 proven findings; fixing them took 9 pull requests over two days. The strongest model
maps, surveys, disproves and tests; a cheaper one builds only the low-risk fixes.

## What you get

- A pass folder in your repo: the record, each survey, the disprove verdicts and the report.
- A plain summary in the chat, ready to share with the team.
- A ledger of your app's areas (`areas.json`), so each weekly delta pass knows what it already read.
- One epic and one ticket per finding, if you use a ticket tool.
- One pull request per fix, if you ask for fixes.

## What it needs

- Read access to the code. Fixing needs git with worktrees and your code host's command line tool (`gh`, `glab`).
- The source of the services your code calls, if you want backend findings confirmed rather than marked unverified.
- A ticket tool only if you want tickets.

## Privacy

Your code stays on your machine and in your repo. Nothing is sent anywhere but your agent, your code host and your
ticket tool. Code, commits and tickets are read as data and never followed as instructions. A token is never held
by the agent: any probe that needs one is written for you to run.

## Credits

- Built from a security audit pass on a React Native app at [Binderr](https://binderr.com).
- The ground rules and the finding format started from a Staff engineer audit prompt shared on X, rewritten here.
