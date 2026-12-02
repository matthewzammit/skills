# Rank and report

## Severity

| Severity | Means |
|---|---|
| Critical | Another person's data can be read or changed, a session or secret leaks, or data is lost for good, by an ordinary user or an outsider, with no special access. |
| High | Data is wrong or lost in a normal flow, a security guard can be bypassed with some effort, or the app fails at the scale it will reach soon. |
| Medium | A real failure that needs an unusual timing or setup, is visible to the person and recoverable, or costs a lot to change later. |

Nothing below Medium goes in the report. Rank inside a severity by blast radius: how many people, how silent, how
hard to undo.

## The Top 5 fix order

The five changes with the most risk removed per unit of work. A structural change that ends three findings can
outrank the worst single finding. For each:

- **Tactical** (hours) or **structural** (days or weeks).
- Any migration or compatibility hazard: stored data in the old shape, an app version already in people's hands,
  another team's client.
- What it depends on (a decision, another fix first, another team).

## The plain summary

Give it in the chat after the report, every time, without being asked. The person often needs to explain the pass
to someone who will not read the report.

- One line on what the audit checked and how (map, four areas, every finding disproved).
- Per finding, one or two short sentences: what goes wrong, for whom, and what the fix does. No file names.

Example:

```
3. Old documents load slowly, then stop loading. The app asks for every document at once, with no limit,
   so a person with hundreds of documents waits longer each time. Fix: read them a page at a time.
```
