# Lessons

From one real run: a React Native app, TypeScript and Jest, 730 test files, 8,959 written tests. Small agents marked
886 tests. Keep rules took out 228, 36 were left alone on purpose, and 622 went to the break test. About 35,000 breaks
later, the break test and the coverage bar had put back 139 of the 622, and 483 were removed: 5% of the suite.

| Lesson | The mistake it prevents |
|---|---|
| Never remove on an agent's word alone. About 1 mark in 5 was put back. | Deleting the only test that catches a mistake. |
| Never cut on the break test alone. It let go a test written for an old bug, because no small break copies that bug. | Losing a regression test that looks like a copy. |
| Say the junk rate from a sample before the full run. | Paying for a full run on a suite with little to cut. This run landed at 5%, the line under which the pick is to stop. |
| Guesses run high. The owner had guessed half. | Promising a big cut before anything is measured. |
| Do not promise a faster CI. The test step stayed at 76 s: half of it was loading each test FILE. | Cutting tests for speed. To go faster, look at files and setup. |
| A break must also force a check to always true and always false. | A test looking useless because no break could reach what it guards. |
| Cap how often a break may run. One endless loop held the run for half an hour. | A run that never ends. |
| Do not lower a property test's run count without reading its comment. | Weakening a test that was tuned to find a rare case. |
| After the cut, remove unused helpers, but a helper used only as a type is still used. | A clean-up that breaks the type check. |
| Check that exactly the picked list is gone. | A test lost to a bad edit, which a green run cannot show. |
| Look for good tests in the agents' session records, not only in CI. CI had 193 green runs and no red one. | Thinking no test ever caught anything. |

## What it cost

281 helper agents and about 187 million tokens: 26 million new input, 157 million cached re-reads and 3.5 million
output. About $62 at list price in December 2026: $24 for the lead on the strongest model, $15 for the small model
that marked, $23 for the mid model that checked. About six and a half hours, one pause for a usage limit included. It
marked everything twice; a normal run marks once.
