# Marking

Marking is cheap and often wrong: in the real run the break test and the coverage bar put back about 1 marked test in
5. A mark is a candidate, never a verdict.

## Reasons to cut

| Reason | Means | Example |
|---|---|---|
| Near-copy | Another test checks the same rule with inputs that take the same path. | Two VIP customers, both expect a fee of 0. |
| Cannot fail | No mistake in the code turns it red. | `expect(true).toBe(true)`; asserting on a value the test itself set. |
| Types prove it | The type checker already refuses the mistake. | Checking that a `string` field is a string. |
| Copied constant | It repeats a value from the code, with no rule behind it. | `expect(PAGE_SIZE).toBe(20)`. |
| Tests a library | It checks the platform or a dependency, not your code. | That `JSON.parse` parses JSON. |
| Removed feature | It checks that something deleted is still gone. | No button called "Old export". |

Not a reason: the test is slow, long, old or ugly, or it was written by an agent.

## Always keep

- A test in a locked file (see [good-tests.md](good-tests.md)).
- A test tied to a bug or ticket number, in its title, a comment or the commit that added it.
- A test that reads the repo (files, config, the folder tree) to hold a rule. It often covers no line of code, so a
  break test cannot speak for it.
- A property test. Do not lower its run count either, without reading the comment beside it.
- In a keep area (sign-in, tokens, privacy, locks, permissions, payments and money maths, data migrations,
  concurrency, consent): anything but an exact copy of a test that stays. Exact means the same inputs and the same
  checks.

The boundary value is not a near-copy: 100 and 101 around a limit of 100 take different paths.

## How to batch

`estimate.js` cuts the test files into batches of at most 14 files and 1,100 lines, sorted by path, so one helper
sees neighbouring files. A file longer than that is a batch of its own. One helper takes one batch, reads the tests
and the code they call, and writes one marks file.

A near-copy is only visible to a helper that sees both tests. Copies spread over two batches are missed. Missing one
costs nothing.
