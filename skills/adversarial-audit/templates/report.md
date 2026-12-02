# Security Audit pass <N>: <repo>

<date>. Scope: <whole repo | areas>. <count> candidates surveyed, <count> confirmed, <count> unverified, <count>
dropped.

## 1. The system as built

<at most 15 lines: entry points, state owners, storage and caches, async flows, trust boundaries>

**Hidden invariants**

1. <rule> (relies on it: <path:line>)
2. <rule> (relies on it: <path:line>)
3. <rule> (relies on it: <path:line>)

## 2. Correctness

### [Severity: <level>] <title>

- **Location:** <path:line-line> (+ related call sites)
- **Root cause:** <the flaw>
- **Trigger:** <step by step>
- **Blast radius:** <what breaks, who, how silent, how recoverable>
- **Minimal fix:** <fix and tradeoffs>
- **Verified:** CONFIRMED | UNVERIFIED (<what could not be checked, and who can>)

## 3. Security and trust

<same format>

## 4. Scale

<same format>

## 5. Structure

<the flaws, each with code evidence: duplicated sources of truth, one rule spread over many files, what happens
when a dependency is slow, partial or restarts>

## 6. Top 5 fix order

| Rank | Change | Ends findings | Tactical or structural | Hazards and dependencies |
|---|---|---|---|---|
| 1 | | | | |

## Dropped

| Candidate | The guard that stops it |
|---|---|
