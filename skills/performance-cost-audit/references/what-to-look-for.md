# What to look for

Leads, by area. Each needs proof before it is a finding, and the worth test after that.

| Area | Look for | Prove it by | Usual false alarm |
|---|---|---|---|
| App start | Calls, files and work done before the first useful screen; one call waiting on another that does not need it. | A trace of a cold start: count, order, wall time. | Work that runs after the screen is already usable. |
| Repeated reads | The same data asked for twice in one visit, or by two parts of one screen. | The exact repeats in `requests.js`, then the two callers in code. | A second read after a write, which must be fresh. A retry on a real failure. |
| Over-fetching | `select *`, whole records for one field, lists with no page or limit. | The fields used in code against the fields returned; the response size. | A small table that will stay small. |
| N+1 and indexes | A query or call inside a loop; the same path with many ids; a filter or sort on a column with no index. | The query log for one request, or the database's query plan. | A loop over a fixed handful. An index on a table of 100 rows. |
| Caches | Data that rarely changes, read on every visit; a cache that is never hit, or never cleared. | Hits and misses, or two visits traced back to back. | Data that must be fresh: balances, permissions, stock. |
| Images and assets | Files far bigger than the size drawn; photos stored as lossless; no cache headers. | Bytes on the wire against pixels on screen. | A file another product needs at full size. A master kept on purpose. |
| Bundle | A big library for one function; code for every screen loaded at start; two versions of one library. | The build folder, or the bundler's report. | Code already split and loaded on demand. |
| Polling and jobs | Timers and schedules that run when nobody looks: hidden tab, app in the background, no new data possible. | How often it runs, times who is listening. | A schedule a person or a law relies on. |
| Logs and telemetry | A log line per request or per row; whole objects logged; events nobody reads; sampling at 100%. | Volume and cost from the logging bill or dashboard. | An audit trail kept on purpose. |
| Retries | Retrying an answer that will never change (404, 403, a validation error); no back-off. | The repeated failures in `requests.js` and the retry rule in code. | A 404 that means "not ready yet". |
| AI model calls | No prompt caching on a repeated prefix; a large model for a small job; the whole history or file sent again each time. | Token counts from the response or the bill, per call type. | A large model chosen after a small one failed. |
| Files shipped by mistake | Source maps, tests, fixtures, masters or unused assets in the build. | The build folder against what the app loads. | Files loaded by a name built at run time. |
