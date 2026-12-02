# Survey

## Trace, do not skim

A file read alone looks correct. The flaws this audit is for live between files: a value set in one module and read
in another one tick too late, a check in the screen that the API path skips, a cache filled under one user and read
under the next. Each helper follows data, control, state and trust from where it enters to where it is used.

Good starting points:

- each hidden invariant from the map: try to make it false;
- each trust boundary: what reaches it unchecked;
- each async flow: what happens if it answers late, twice, never, or after sign-out or a switch;
- each list or read: what happens with 10,000 rows, or none.

## What not to report

The person asked for the few findings that matter. Leave out:

- formatting, naming, comments, file size, "add more tests" with no failure behind it;
- small duplication that has never drifted;
- a case no caller can reach today (it may go in a "latent" note, never in the report);
- a general checklist item with no path through this code ("consider rate limiting");
- anything the repo's principles record as a choice made on purpose.

## Confidence

Each candidate carries one of:

- **Proven**: the helper followed the whole path and names the input or timing that triggers it.
- **Likely**: the path is clear, but one link (a server check, a library's behaviour) was not read.
- **Suspected**: a smell worth a second look.

All three go to step 4. Only the disprove step decides what stays.

## Scale findings

Say the number. "Slow with many documents" is not a finding; "one request per document on every open, 400 requests
for 400 documents, no page size" is.
