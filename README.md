<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark-v9.png">
  <img src="assets/banner-light-v9.png" alt="matthewzammit/skills: skills for product teams building with AI agents. figma-from-code, dev-loop-audit, qol-pass, code-quality-review, adversarial-audit, weekly-audit, weekly-progress-note, retro-session, verify-setup, tests-cleanup, performance-cost-audit, compute-audit." width="100%">
</picture>

# Skills for product teams building with AI agents

[![skills.sh](https://skills.sh/b/matthewzammit/skills)](https://skills.sh/matthewzammit/skills)

Ready-made workflows for design, quality, code review and team updates. Each one comes from shipping a real app with
AI agents.

Each skill is a folder: a `SKILL.md` your agent follows, and a `README.md` for you. They ask before they change
anything and check their own work. They work in Claude Code, Cursor, Codex and [other agents](https://skills.sh).

## Skills

**Design**

<table>
<tr><th width="200" align="left">Skill</th><th align="left">What it does</th><th width="200" align="left">When you run it</th></tr>
<tr><td><a href="skills/figma-from-code/">figma-from-code</a></td><td>Builds your Figma from your codebase: every screen and state, in light and dark, on a real design system. Then keeps it updated as the code changes, with a weekly check it schedules for you. Works with a Figma file you already have, too.</td><td>Once to build, then after a change or a release, and weekly</td></tr>
</table>

**Product**

<table>
<tr><th width="200" align="left">Skill</th><th align="left">What it does</th><th width="200" align="left">When you run it</th></tr>
<tr><td><a href="skills/qol-pass/">qol-pass</a></td><td>Checks your app against a quality standard, one section at a time: dead ends, wrong data, wording, empty and error states, text size, accessibility. Writes the standard if you have none.</td><td>Any time, one section at a time</td></tr>
<tr><td><a href="skills/weekly-progress-note/">weekly-progress-note</a></td><td>Prepares a summary of what was built and what is next, in plain words. Ready for your PM update.</td><td>Every Monday, or any time</td></tr>
</table>

**Engineering**

<table>
<tr><th width="200" align="left">Skill</th><th align="left">What it does</th><th width="200" align="left">When you run it</th></tr>
<tr><td><a href="skills/code-quality-review/">code-quality-review</a></td><td>Reviews your whole codebase with a team of agents and turns what they find into small pull requests, each reviewed and checked in the running app. Finds implicit state machines too.</td><td>Once per quarter, or before a big release</td></tr>
<tr><td><a href="skills/adversarial-audit/">adversarial-audit</a></td><td>Asks what can really break or be attacked. Reads your whole codebase like an attacker, proves every finding with a second agent, and hands back only the few that matter, ranked, with a Top 5 fix order and a plain summary.</td><td>Before a launch, at a milestone, or after an auth or data change</td></tr>
<tr><td><a href="skills/dev-loop-audit/">dev-loop-audit</a></td><td>Finds what slows down your CI, git hooks and agents, ranked by minutes lost, with the fixes. Its deep run finds where your agents wait and what could be much faster. The deep run uses a lot of tokens, so it says the cost first.</td><td>Every Monday, or any time. The deep run: every 1 to 3 months</td></tr>
<tr><td><a href="skills/tests-cleanup/">tests-cleanup</a></td><td>Finds tests that prove nothing, proves it by breaking your code on purpose, and removes only the ones you pick. Says the cost first: it uses a lot of tokens.</td><td>Every 3 months, or when tests pile up</td></tr>
<tr><td><a href="skills/performance-cost-audit/">performance-cost-audit</a></td><td>Finds what makes your app slow or costs money, proves it, asks whether it is worth doing, and builds only what you pick. The full run uses a lot of tokens, so it says the estimate first.</td><td>Before a big launch, when a bill jumps, or when users say it is slow</td></tr>
<tr><td><a href="skills/compute-audit/">compute-audit</a></td><td>Finds where you were bottlenecked by CPU, RAM and compute while agents worked, and how your codebase and workflows can use less, ranked by size of win and level of risk. Says the cost first: it can use a lot of tokens. Waits for your go-ahead.</td><td>When your computer is slow, freezes or fills up, or every 1 to 3 months</td></tr>
<tr><td><a href="skills/retro-session/">retro-session</a></td><td>Finds what went wrong in an agent session, including failures a quick read misses, and fixes them with checks, hooks and scripts. Keeps a record, so a problem that comes back is fixed at its cause.</td><td>After a long session</td></tr>
<tr><td><a href="skills/verify-setup/">verify-setup</a></td><td>Sets up your repo so agents prove their work before each commit: a verify skill, the right checks for each change, and a stamp on every commit that says what ran. You look at the result.</td><td>Once per repo, then after a week</td></tr>
<tr><td><a href="skills/weekly-audit/">weekly-audit</a></td><td>Reviews every change of the week for security, accessibility, design and code quality, with the review skills you install. Every finding is checked against the code.</td><td>Every Monday, or any time</td></tr>
</table>

More are on the way. Watch the repo to hear when they land.

## Install (30 seconds)

**Any agent** (Claude Code, Cursor, Codex and more):

```bash
npx skills add matthewzammit/skills
```

It asks which skills you want, which agents, and where: this project only, or global (every project on your
computer).

**Updates:** run the same command again.

**Or as a Claude Code plugin**, in one command:

```bash
claude plugin install matthewzammit-skills --marketplace matthewzammit/skills
```

On Claude Code older than v2.1.292, add the marketplace first, then install:

```bash
claude plugin marketplace add matthewzammit/skills
claude plugin install matthewzammit-skills@matthewzammit
```

**Updates:** run `/plugin marketplace update matthewzammit`, or turn on auto-update for this marketplace in `/plugin`,
under Marketplaces.

Pick one way per agent, or you get every skill twice. That's it: each skill asks for what it needs the first time you
run it.

## What they do for you

### Design

#### #1: Build your Figma from your codebase

<p align="center">
  <img src="assets/figma-from-code.png" alt="Figma from code: your app's code on the left, Claude Code in the middle, and on the right a Figma file with screens in light and dark, an empty state, and a design system of colours, buttons and components." width="100%">
</p>

[**figma-from-code**](skills/figma-from-code/) builds your app in Figma from its code: every screen and state, in light
and dark, with responsive web views, on a design system of real components. Then it keeps
it updated after each change, and checks it every week.

When AI builds the product with you, nobody draws every screen in Figma first. But Figma is still where your team
reviews, finds a screen, and makes marketing assets.

> On the [Binderr](https://binderr.com) Wallet app, Claude rebuilt about **716 screens**, **144 components** and a
> **28-slide brand deck** in two days, much of it overnight.

[Read more about Figma from code](skills/figma-from-code/)

<br>

### Product

#### #2: Keep your product to a quality standard

<p align="center">
  <img src="assets/qol-pass-banner.png" alt="Quality of Life (QoL) pass: a QUALITY.md on the left, your agent in the middle, and on the right a numbered list of findings for one section, each with its area and a fix, and the question which to build." width="100%">
</p>

[**qol-pass**](skills/qol-pass/), a Quality of Life (QoL) pass, checks one section of your running app against your
quality standard: behaviour, dead ends, wrong data, wording, empty and error states, layout at the largest text
size, motion and accessibility. No written standard yet? It writes a `QUALITY.md` from what your code already does.
You get a list of fixes, and it builds the ones you pick, with before and after screenshots.

Code review catches bugs, not a blank screen, a vague button or a cut-off label. A written standard holds every
section to the same bar, not one person's taste.

[Read more about the Quality of Life pass](skills/qol-pass/)

<br>

#### #3: Prepare a summary of what was built

<p align="center">
  <img src="assets/weekly-progress-note.png" alt="Weekly progress note: merged pull requests, releases and the changelog on the left, your agent in the middle, and on the right a short draft note with what shipped last week and a suggested plan for this week." width="100%">
</p>

[**weekly-progress-note**](skills/weekly-progress-note/) prepares a short summary of what was built and what is next,
in plain words: perfect for a PM, founder or client update. Every line comes from something merged or released. Use
it for last week, the last 7 days or any dates. It never posts: you edit it and send it.

The changelog lists every change, but nobody reads it. This is the short version, ready in a minute.

[Read more about the weekly progress note](skills/weekly-progress-note/)

<br>

### Engineering

#### #4: Find what slows down your CI and agents

<p align="center">
  <img src="assets/dev-loop-audit.png" alt="Dev loop audit: GitHub Actions, git hooks and Claude Code transcripts on the left, Claude Code in the middle, and on the right minutes lost per area (agent time, gate, CI) and fixes ranked by minutes saved." width="100%">
</p>

[**dev-loop-audit**](skills/dev-loop-audit/) finds what slowed your team down, ranked by minutes lost:

- **CI:** failed and flaky runs, slow jobs, billed minutes, and code on main with no passing run.
- **Git hooks:** missing hooks, checks that differ from CI, and slow pushes.
- **Agents:** waits, retries, blocked commands, and slow simulator or browser checks (Claude Code only for now).

It double-checks the biggest problems, keeps a trend week to week, and builds the fixes you pick. Most audits look
only at CI.

**The deep run** (`/dev-loop-audit deep`) answers "where do my agents wait, and what could be 10x faster?" It puts every
minute of the last 4 weeks on a command, reads the code of the slowest ones to find the cause, and gives you a list
ranked by size of win and risk. On our app the weekly run had missed eleven fixes that it found: release scripts went
from 38 s to 7 s, and a ticket search from 14.5 s to under 3 s.

It uses a lot of tokens (about 15 million for us), so it shows you the time map and the cost first, and waits for your
yes.

Thanks to:

- [Simon Agius Muscat](https://github.com/simonamdev), who suggested this audit.
- [Pontus Abrahamsson](https://x.com/pontusab/status/2121982070193058191), for the test-speed checks.
- [Vincent Koc](https://vincent.build/openclaw-ci-cost-reduction/), for the test-growth and setup checks.

[Read more about the dev loop audit](skills/dev-loop-audit/)

<br>

#### #5: Make your agent's next session go better

<p align="center">
  <img src="assets/retro-session.png" alt="Session retro: an agent session's transcript on the left, your agent in the middle, and on the right findings ranked by cost, a repeat traced to its cause, and the fix with a pull request." width="100%">
</p>

[**retro-session**](skills/retro-session/) reviews an agent session and fixes what went wrong where it starts: a
check, a hook, a script or a pointer in a doc. It looks for what a quick read misses:

- **Hidden failures:** a command that failed while its result looked fine.
- **Noisy guardrails:** a hook or check that fires when the work is already right.
- **Repeats:** a problem that came back after an earlier fix.
- **Your corrections:** every "no, I said" is a rule the agent did not have.

Each finding comes with its cost and one line of proof. It keeps a record of every retro, so a repeat is fixed at
its cause, not patched again. Claude Code only for now.

A rule in a doc is easy to forget. A fix the agent runs into works without anyone remembering it.

[Read more about the session retro](skills/retro-session/)

<br>

#### #6: Review every change for security, accessibility and quality

<p align="center">
  <img src="assets/weekly-audit.png" alt="Weekly audit: last week's commits and your installed review skills on the left, your agent in the middle, and on the right one checked list of findings with severity, a decision with options, and what carried over." width="100%">
</p>

[**weekly-audit**](skills/weekly-audit/) reviews every change since the last run for security, accessibility, design
and code quality, with the review skills you install. It checks each finding against the code, drops the false
ones, and keeps a record every week. Choices come with options and a pick, and open findings carry over to next
week. Turn on fixes, and it opens a draft pull request for each simple one.

When agents write much of the code, a week brings more changes than anyone can read closely. This gives every one of
them a proper review. It also tells you which review skills to install for your stack.

[Read more about the weekly audit](skills/weekly-audit/)

<br>

#### #7: Let your agents prove their own work

<p align="center">
  <img src="assets/verify-setup.png" alt="Verify setup: one change on the left, with its diff, the checks it needs and the running app, your agent in the middle, and on the right the commit with its Verified line and this week's count of stamped, unstamped and none commits." width="100%">
</p>

[**verify-setup**](skills/verify-setup/) sets up your repo so every AI agent proves its work before it commits. The
repo gets its own `verify` skill: the checks the change needs, cheapest first, then the real app, run and looked at.
Each commit carries a stamp, `Verified: lint, test, app`, that says what ran. A hook counts the stamps. It starts
in observe mode and never blocks, and you switch to enforce after a clean week.

Reading every diff does not scale when agents write the code. This lets you say what "done" means and look at the
proof. It also shows how many commits were never verified. Based on [the Claude Code team's post on verification](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/).

[Read more about verify setup](skills/verify-setup/)

<br>

#### #8: Review your whole codebase and land the fixes

<p align="center">
  <img src="assets/code-quality-review.png" alt="Code quality review: your codebase split into sections, with lenses and the rules you agreed, on the left, your agents in the middle, and on the right small pull requests, one fix each, sorted into three lists to merge and big items as tickets." width="100%">
</p>

[**code-quality-review**](skills/code-quality-review/) reviews your whole codebase with a team of agents. A lead agent
splits the code into sections and sends a read-only survey agent to each, with lenses for bugs, security, failure
modes, speed, tests, structure and implicit state machines. You pick what to fix. Cheaper helper agents build each fix
on its own branch, every diff gets a review, and each fix is checked in the running app before its pull request
opens. It merges them in the right order when you say yes.

A review of one diff never sees the bug that spans two folders. This reads the whole app, and keeps you in control:
four questions up front, nothing built before you pick, decisions asked in one batch.

[Read more about the code quality review](skills/code-quality-review/)

<br>

#### #9: Find what can really break or be attacked

<p align="center">
  <img src="assets/adversarial-audit.png" alt="Adversarial audit: your codebase mapped as built, with its trust boundaries, hidden invariants and four areas, on the left; your agents attack, then disprove; on the right, Security Audit pass 1 with proven findings ranked by blast radius, and how many were confirmed, unverified and dropped." width="100%">
</p>

[**adversarial-audit**](skills/adversarial-audit/) reads your whole codebase like an attacker. It maps the system and
the rules it relies on but never checks, sends a read-only agent to each area (correctness, security, scale,
structure), and then has a fresh agent try to disprove every finding. Only the proven ones reach you, ranked by blast
radius, with a Top 5 fix order and a plain summary you can share. On your yes it files "Security Audit pass N" with a
ticket per finding, and fixes them one pull request at a time. Between full passes, a weekly delta pass reads only
the areas that changed, re-reads an area in full when a lot of it moved, and tells you when a new full pass is due.
It joins your weekly-audit run if you have one, or sets up its own.

Not sure which review you need? code-quality-review asks how to make the code better and lands many small fixes;
adversarial-audit asks what can really break or be attacked and finds only the few that matter.

[Read more about the adversarial audit](skills/adversarial-audit/)

<br>

#### #10: Clear out tests that prove nothing

<p align="center">
  <img src="assets/tests-cleanup.png" alt="Tests cleanup: your test suite on the left, your agents in the middle, and on the right findings with proof: a copy that can go, a test that notices nothing, and one that stays because it is the only catcher." width="100%">
</p>

[**tests-cleanup**](skills/tests-cleanup/) finds the tests that would not be missed. Small agents mark candidates, then
it breaks your code on purpose and writes down every test that notices. You get a numbered list with the proof, pick
what goes, and get one pull request.

AI agents write tests fast and seldom delete one. An agent's opinion is not enough to delete a test: on our run the
break test and the coverage bar put back about 1 mark in 5.

It uses a lot of tokens (about $62 for 8,959 tests), so it says your estimate first and offers a sample.

[Read more about tests cleanup](skills/tests-cleanup/)

<br>

#### #11: Find what makes your app slow or expensive

<p align="center">
  <img src="assets/performance-cost-audit.png" alt="Performance and cost audit: your app on the left, your agents in the middle, and on the right the findings of one real run: 14 ideas true after the attack, 1 worth doing." width="100%">
</p>

[**performance-cost-audit**](skills/performance-cost-audit/) reads your bills and usage first, measures the calls at
app start and the biggest files, and has a second agent try to prove each idea wrong. Then it asks whether the idea is
worth doing, gives you a numbered list and builds only what you pick.

True is not the same as worth it. On one real run 14 ideas held up and almost none was worth building, so "build
nothing" is a good result.

The quick run uses no helpers. The full run uses a lot of tokens (about 12 million on one run), so it says the estimate
first and waits for your yes.

[Read more about the performance and cost audit](skills/performance-cost-audit/)

<br>

#### #12: Stop running out of CPU, memory and disk

<p align="center">
  <img src="assets/compute-audit.png" alt="Compute audit: your computer's history on the left, your agents in the middle, and on the right wins ranked by size and level of risk." width="100%">
</p>

[**compute-audit**](skills/compute-audit/) answers one question: "Audit my history and find where we were bottlenecked
by CPU, RAM and compute. How can we use less compute? Rank by size of win and level of risk, and wait for my
go-ahead." It reads the load, swap and disk numbers your agents already printed, the heavy jobs that ran at once, and
what holds the memory now, then lists codebase and workflow wins.

It can use a lot of tokens, so it shows the free numbers and the cost first. Its steps come from one audit done by hand
and have not been run end to end as this skill yet.

[Read more about the compute audit](skills/compute-audit/)

## Contributing

Run reports and pull requests are welcome, above all from web apps. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Made by [Matthew Zammit](https://github.com/matthewzammit). If a skill helps, open an issue and say
what worked.
