<p align="center">
  <img src="../../assets/tests-cleanup.png" alt="Tests cleanup: your test suite on the left, with its tests, the breaks and the locked good tests; your agents in the middle; on the right the findings, one that can go, one that notices nothing and one that stays because it is the only catcher, with the numbers of one real run." width="100%">
</p>

# Tests cleanup

**Which of your tests prove nothing?** AI agents write tests fast and seldom delete one. This skill finds the tests
that would not be missed, proves it by breaking your code on purpose, and hands you a numbered list. You pick. It
removes only those, in one pull request.

## It uses a lot of tokens

A full run reads every test file and breaks your code thousands of times. It **tells you the estimate first and
waits**, and it offers a **sample**: a small slice that shows your real junk rate before you pay for the rest.

One real run, on an app with 8,959 tests:

| What | Tokens or cost |
|---|---|
| New input | 26 million tokens |
| Cached re-reads (much cheaper) | 157 million tokens |
| Output | 3.5 million tokens |
| **All** | **about 187 million tokens, 281 helper agents** |
| Lead, strongest model | $24 |
| Marking, small model | $15 |
| Checks, mid model | $23 |
| **All, at list price in December 2026** | **about $62** |

It took about six and a half hours, one pause for a usage limit included. That run marked everything twice; a normal
run marks once. Your numbers can differ.

## What it removes

| Reason | For example |
|---|---|
| Near-copy | Two VIP customers, both expect a fee of 0. |
| Cannot fail | `expect(true).toBe(true)`. |
| Types prove it | A test that a `string` field is a string. |
| Copied constant | `expect(PAGE_SIZE).toBe(20)`. |
| Tests a library | That `JSON.parse` parses JSON. |
| Removed feature | That a deleted button is still not there. |

**What stays:** tests that caught real mistakes, tests tied to a bug or ticket, tests that read the repo, property
tests, and anything in sign-in, tokens, privacy, locks, permissions, money, data migrations, concurrency or consent,
unless an exact copy of it stays.

## How a run goes

```
say the cost and wait                   sample, full or stop
   |
run the suite once, green               saved, to compare later
   |
lock the good tests                     the ones that went red and made you fix the code
   |
sample: mark, break, verdict            your junk rate; a full run only after a second yes
   |
the list: can go, put back, not proven  nothing changed yet
   |
cut what you picked                     one pull request, never merged
```

## What a finding looks like

```
3. src/fee.test.js:4 "is free for another vip"
   Near-copy. Reached by 4 breaks, noticed 3, all 3 also noticed by "is free for a vip". Pick: remove.

Put back: src/fee.test.js:12 "drains" is the only catcher of src/fee.js:6 "n > 0" to "false".
```

## You stay in control

- Nothing that costs tokens in bulk starts before your yes.
- Nothing is deleted before you pick by number.
- The break test runs on a copy of your code, and a tool is installed only if you say so.
- After the cut it proves that exactly your list is gone. It never merges.

## When to run it

When tests pile up: about every 3 months, or when dev-loop-audit says your tests grow faster than your code. Not every
week.

## Which one do I need?

| You want | Use |
|---|---|
| To remove tests that prove nothing | **tests-cleanup** |
| Faster CI, hooks and agents, checked weekly | [dev-loop-audit](../dev-loop-audit/) |
| Better code, landed as small pull requests | [code-quality-review](../code-quality-review/) |

## Install

Follow [Install](../../README.md#install-30-seconds) in the main README, and pick tests-cleanup when it asks. Best in
an agent that can start helper agents (subagents).

## Run it

| You type | What happens |
|---|---|
| `/tests-cleanup` | Cost first, then the sample. |
| `/tests-cleanup full` | Cost first, then every test file. |
| `/tests-cleanup cut 1 4 7` | Removes those items from the last list. |
| `/tests-cleanup resume` | Picks up where a run stopped. |

When installed as a Claude Code plugin, the command is `/matthewzammit-skills:tests-cleanup`.

## What it will not do

- **Make CI much faster.** Removing 483 tests left our test step at 76 s: half of it was loading each test file.
- Cut half your suite on a guess. The owner had guessed half; the proven number was 5%.
- Write new tests. It lists the breaks no test noticed, and you decide.

## What it needs

- A test suite that is green, and git.
- Node 18 or newer for the scripts.
- For JavaScript and TypeScript, [Stryker](https://stryker-mutator.io), installed outside your repo if you say yes.
- Tried so far: Jest on one React Native app. Other tools and languages are not tried yet; for some it breaks the code
  by hand, on the sample only.

## Privacy

Your code stays on your machine and in your repo. To find tests that caught mistakes it reads Claude Code session
files on your computer; the script prints only paths, test names, counts and dates. Nothing is sent anywhere but your
agent and your code host.

## Credits

- Built from a test purge on a React Native app at [Binderr](https://binderr.com).
- [Stryker](https://stryker-mutator.io) does the breaking for JavaScript and TypeScript.
