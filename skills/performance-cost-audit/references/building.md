# Building the picks

Only the numbers the person picked, from the newest report. If the code changed since, check the finding still holds.

1. **Before number first.** Run the command that will prove the gain, and save its output in the run folder.
2. **One win, one small pull request, one helper**, on a new branch from the main branch. Do not add a second fix you
   met on the way: note it for the report.
3. **A second yes** before anything that touches billing, sign-in, database migrations or deleting data: name the exact
   change (the table, the setting, the files) and wait.
4. **Files another product uses.** Keep the dimensions and the names; recompress only. Check whether staging and
   production read the same files or the same storage: if they do, a change reaches production at once, so say that
   before you ask. Keep the originals.
5. **After number, with the same command**, on the same data and machine. A timing is taken at least three times each,
   old and new in turn.
6. **The repo's own checks** (tests, types, lint, the app run and looked at) are green.
7. **The pull request** says: the before and after with units, how to repeat the measure, what could go wrong, and how
   to undo it.
8. **Never merge.** No measured gain, or a gain under the `worth` line: close it and say so.

Do not change a plan, a limit or a setting at a provider. Write the steps for the person.
