# Cutting

Only what the person picked, on a new branch from the current main branch.

1. **Write `picked.json`** from the `tests` of each picked item in `verdict.json`:
   `[{"file": "src/fee.test.js", "name": "fee runs"}]`.
2. **Remove the tests.** Remove the whole test, its `it.each` table included. Remove an empty group, and a file with no
   test left. Edit by reading the file, not by cutting line ranges: line numbers move as you go.
3. **Clean up.** Remove helpers, fixtures, mocks and imports nothing uses now. A helper used only as a type is still
   used. Run the type checker before you believe a helper is unused.
4. **Change nothing else.** No rewrites, no renames, no run counts, no source code.
5. **Check:** the full suite, the coverage bar, types and lint. All green.
6. **Coverage fell under the bar?** Put back the test that held it, take it out of `picked.json`, and tell the person.
   Never lower the bar and never exclude a file to pass.
7. **Prove it:** save the new run as `after.json` and run `compare-runs.js`. Anything gone that was not picked, or
   picked and still there, is fixed before the pull request.
8. **One pull request.** In the body: tests, files and test run time before and after; what was removed, by reason;
   what was put back; and the checks that ran. Follow the repo's own rules for branches, commits and pull requests.
   Never merge it.

Say the run time as measured, also when it did not move. Fewer tests often do not mean a faster run: in the real run
the test step stayed at 76 s, because half of it was loading each test file.
