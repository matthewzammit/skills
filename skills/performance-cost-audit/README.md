<p align="center">
  <img src="../../assets/performance-cost-audit.png" alt="Performance and cost audit: your app on the left, with its calls at start, its files and its bills; your agents in the middle; on the right the findings of one real run, 14 ideas true after the attack, 1 worth doing, photos from 23.3 MB to 4.5 MB." width="100%">
</p>

# Performance and cost audit

**What makes your app slow or expensive, and which of it is worth fixing?** This skill reads your bills and usage
first, measures what your app loads, has a second agent attack every idea, and then asks a question most audits skip:
is it worth doing? You pick. It builds only that, one small pull request per win.

It works on web, mobile and backend code. For slow CI or slow agents use [dev-loop-audit](../dev-loop-audit/).

## Three ways to run it

| You type | What it does | Cost | When |
|---|---|---|---|
| `/performance-cost-audit` or `quick` | Bills and usage, the calls at app start, the biggest files, a scan for leads. No helper agents. | A normal session. | First, always. |
| `/performance-cost-audit full` | The quick run, then helpers that hunt and other helpers that try to prove each idea wrong. | **A lot of tokens.** It says the estimate and waits for your yes. | A bill is real money, or people wait and nobody knows why. |
| `/performance-cost-audit build 1 3` | Builds only those numbers from the last report, each with a before and after number. Never merges. | One helper per pick. | After you read the list. |

`resume` picks up where a run stopped. When installed as a Claude Code plugin, the command is
`/matthewzammit-skills:performance-cost-audit`.

## It can use a lot of tokens

The quick run starts no helpers. A full run does. The one real run with 4 helpers, over about 304,000 tracked source
lines:

| What | Tokens |
|---|---|
| Cached re-reads (much cheaper) | 10.2 million |
| Cache writes | 1.4 million |
| Output | 0.08 million |
| **All** | **11.7 million, about 14 minutes** |

That leaves out the lead agent's own tokens. With a server and database of your own it starts 6 helpers, so expect
more. Your numbers can differ.

## True is not worth it

On one real run, on a mobile app, 14 ideas held up after a separate agent attacked each one. Almost none was worth
building: the app had few users, and the only bill that could be read was $0. One idea undid something chosen on purpose. The win that counted
was plain: 91 photos, 23.3 MB, about 4.5 MB at the same dimensions as JPEG quality 85.

So **"build nothing" is a good result**, and the skill says it.

## What a list looks like

```
Worth it
1. 91 photos are 23.3 MB (measured). About 4.5 MB at the same dimensions as JPEG q85 (measured on copies).
   Everyone who opens a list waits for them. Effort: small. Risk: another product shows the same files. Pick: build.

Needs you or another team
- Error reports are sampled at 100%: a setting in your plan.

True, but not worth it
- Settings are fetched 3 times at start: in the background, nobody waits.
- A cache for the profile read: 40 ms, 60 people a month, and old data could show.

Which should I build? Numbers, or 'none'.
```

The photo numbers are from one real run. The rest is an example.

## You stay in control

- Bills first, read only. It never signs in, and never changes a plan, a limit or a setting.
- A bill it cannot see is "not checked", never $0.
- Nothing is changed before you pick by number.
- Billing, sign-in, migrations and deleting data need a second yes with the exact change named.
- It never merges.
- Run it before a big launch, when a bill jumps or when users say it is slow. Not on a schedule.

## Which one do I need?

| You want | Use |
|---|---|
| A faster, cheaper app for your users | **performance-cost-audit** |
| Faster CI, hooks and agents | [dev-loop-audit](../dev-loop-audit/) |
| Better code all over, speed included, landed as small pull requests | [code-quality-review](../code-quality-review/) |

## Install

Follow [Install](../../README.md#install-30-seconds) in the main README, and pick performance-cost-audit when it asks.
The full run works best in an agent that can start helper agents (subagents).

## What it needs

- A git repo, and Node 18 or newer for the two scripts.
- For the calls at start: a HAR file (your browser's network tab, or a proxy) or a trace you already have.
- For bills: a command line tool or connector already signed in, or the numbers from you.

## Privacy

Your code stays on your machine and in your repo. A HAR file holds tokens and personal data: it stays in a scratch
folder, is never printed and is deleted at the end. The scripts print no headers, bodies, cookies or query values, and
no file contents. A report with your bills never goes into a
public repo. Nothing is sent anywhere but your agent and your code host.

## Credits

Built from one real run on a mobile app.
