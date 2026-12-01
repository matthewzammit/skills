<p align="center">
  <img src="../../assets/weekly-progress-note.png" alt="Weekly progress note: merged pull requests, releases and closed tickets on the left, your agent in the middle, and on the right a short note with what shipped last week and a suggested plan for this week." width="100%">
</p>

# Weekly progress note

**Prepare a summary of what was built, ready for your PM update.** It reads what was merged and released, and
writes a short note in plain words: what shipped, and what is next. You edit it and send it yourself.

The changelog lists every change, but nobody reads it, and nobody has time to write the short version. This takes a
minute.

## Install

Follow [Install](../../README.md#install-30-seconds) in the main README, and pick weekly-progress-note when it asks which skills you want. It works in Claude Code,
Cursor, Codex and other agents.

## Run it

| You type | What it covers |
|---|---|
| `/weekly-progress-note setup` | Once per repo: the default period, where sent notes are kept, and the weekly routine, which it creates for you. |
| `/weekly-progress-note` | The default period (last week, Monday to Sunday, unless you changed it). |
| `/weekly-progress-note 7d` | The last 7 days. |
| `/weekly-progress-note 2026-10-01..2026-10-14` | Any two dates. |

When installed as a Claude Code plugin, the command is `/matthewzammit-skills:weekly-progress-note`. It also
starts when you ask for "a progress note for last week" or "what did we ship".

## What you get

```
Weekly progress, 19 to 25 October
A big week for payments: card payments shipped, and the invoice redesign is half done.

Last week
- Card payments: customers can pay an invoice by card, with receipts by email
- Invoices list: search by customer name, and filters for paid and overdue
- Settings polish: clearer labels, and every page works at the largest text size
- Two releases (1.4.0 and 1.4.1), the second fixing a crash on older phones

This week (suggested)
- Carried over: the invoice redesign (the list is done, the detail page is next)
- Partial refunds from the invoice page
```

With it: what it read (how many changes and releases), last week's plan against what happened, and anything
it was not sure of.

## How it works

- **It reads, never writes:** the main branch's git history, release tags, the changelog and closed tickets, if you have
  them. Only git is required.
- **Every line is true:** each "last week" line comes from something merged, released or closed in the period.
- **It checks last week's plan:** done, partly done, or not started. What did not start carries over.
- **It never posts.** You send the note. Paste back what you sent, and it keeps it, so next week's note can
  compare.

## The weekly run

Setup asks which day and time suit you (Monday 09:00 unless you pick another) and creates the scheduled task for
you when you say yes, in the Claude desktop app or in the cloud. The prompt and the steps by hand are in
[templates/weekly-routine.md](templates/weekly-routine.md).

## Credits

Built from the weekly note we draft for the team on the [Binderr](https://binderr.com) Wallet app.
