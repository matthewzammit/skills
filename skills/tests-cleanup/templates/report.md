# Tests cleanup: <repo>

<date>. <Sample | Full run> over <n> of <total> test files. Suite: <tests> tests, green in <time>.

| Marked | Can go (proven) | Put back | Not proven | Locked good tests |
|---|---|---|---|---|
| <n> | <n> (<% of the tests checked>) | <n> | <n> | <n> files |

## 1. Can go (proven)

### <Reason> (<count>)

| # | Test | Proof | Pick |
|---|---|---|---|
| 1 | `<file>:<line>` "<title>" | reached by <n> breaks, noticed <n>, all <n> also noticed by `<test>` | remove |

Files where every test would go: <list, or "none">.

## 2. Put back (the break test saved it)

| # | Test | Marked as | The break only it noticed |
|---|---|---|---|
| | `<file>:<line>` "<title>" | <reason> | `<file>:<line>` "<from>" to "<to>" |

## 3. Not proven (no break reached it)

These stay unless you say so.

| # | Test | Marked as | Why no break reached it |
|---|---|---|---|

## Gaps: breaks no test noticed

<count>. The top 10:

- `<file>:<line>` "<from>" to "<to>"

## Locked, and not checked

- Good tests, locked: <files, with how each was found>
- Not checked: <batches not run, session records not found, files the tool could not run>
- How the code was broken: <Stryker | PIT | by hand>. <what has been tried, from references/break-test.md>

**Which should I remove? Numbers, 'all proven' or 'none'.** Nothing has been changed so far.
