# Map the system

The map is what every helper reads first. A wrong map sends every survey to the wrong place, so build it from the
code.

## What to write (at most 15 lines)

- **Entry points**: app start, routes, request handlers, jobs, links and pushes from outside.
- **State owners**: for each piece of state that matters (the session, the current user or profile, caches, stored
  files), the one module that owns it and every module that writes it.
- **Storage and cache boundaries**: what is kept in memory, on disk, in a keychain or database, and when each is
  cleared.
- **Async flows**: background refreshes, polls, retries, queues, timers, anything that answers after the person has
  moved on.
- **Trust boundaries**: every place outside input or another service's answer enters, and what checks it there.

## The 3 hidden invariants

An invariant is a rule the code needs to stay true, like "a cached answer always belongs to the person signed in
now" or "a token is never written after sign-out". A **hidden** one is enforced nowhere: no type, schema, lock or
runtime check holds it; only the order things happen to run in does.

Find them by asking of each state owner: what must never be true at the same time, and what stops it? When the
answer is "nothing, it just never happens", that is one. Give each the file:line that depends on it. The surveys
then try to break exactly these.

## Areas

Split the code into 5 to 15 areas along the map: one per state owner or trust boundary that matters, plus the
folders around it. Every source file belongs to one; generated and vendored code belongs to none. Mark each high
risk (a trust boundary, a state owner, secrets or a hidden invariant), low (no state and no outside input) or medium.
The ledger keeps them, so a delta pass reuses this map ([delta.md](delta.md)).

## Sizing

Read the entry points and state owners in full. For the rest, read signatures and call sites. A big repo gets a
code skeleton (bodies stripped) so the whole shape fits in one context.
