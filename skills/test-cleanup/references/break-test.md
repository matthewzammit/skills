# The break test

Break the code on purpose, run the tests, and write down **every** test that goes red. A marked test can go only when
each break it notices is also noticed by a test that stays.

**What has been tried:** Jest on one React Native app; other tools not tried yet. The full clean-up there broke the
code with a script written for that app. The Stryker setup below was tried there on 3 source files. Say in the report
how the code was broken.

## JavaScript and TypeScript: Stryker

[Stryker](https://stryker-mutator.io) makes the breaks. Ask before installing it.

**Recommended: keep Stryker outside the repo**, so nothing is added to the repo's `package.json`. Install it in a
scratch folder and run its program from a scratch worktree of the repo:

```bash
git worktree add <scratch>/breaks HEAD
cd <scratch>/breaks && npm ci
npm install --prefix <scratch>/stryker @stryker-mutator/core @stryker-mutator/jest-runner
<scratch>/stryker/node_modules/.bin/stryker run stryker.cleanup.json
```

**Give it a scratch Jest config.** By default Stryker runs every test related to a changed file, and a small helper is
imported by most of an app: in the trial the first run timed out after 5 minutes. Run only the marked test files and
the test files beside them. Save this as `jest.cleanup.js` in the worktree:

```js
const { collectCoverageFrom, coverageThreshold, ...config } = require('./jest.config.js');
module.exports = { ...config, testMatch: ['<rootDir>/src/fee.test.js', '<rootDir>/src/label.test.ts'] };
```

When the Jest settings are in `package.json`, spread `require('./package.json').jest` instead.

And this as `stryker.cleanup.json` beside it:

```json
{
  "testRunner": "jest",
  "plugins": ["<scratch>/stryker/node_modules/@stryker-mutator/jest-runner/dist/src/index.js"],
  "jest": { "projectType": "custom", "configFile": "jest.cleanup.js", "enableFindRelatedTests": false },
  "coverageAnalysis": "perTest",
  "disableBail": true,
  "mutate": ["src/fee.js", "src/label.ts"],
  "reporters": ["json"],
  "jsonReporter": { "fileName": "<run folder>/mutation-1.json" },
  "ignorePatterns": ["docs", "ios", "android", "assets"],
  "tempDirName": ".stryker-tmp",
  "dryRunTimeoutMinutes": 2,
  "concurrency": 4
}
```

With this the trial ran 100 breaks against 25 tests in 41 seconds, 26 of them start-up.

- `coverageAnalysis: "perTest"` records which test reaches which line.
- `disableBail: true` names **all** the tests that notice a break, not only the first. `verdict.js` refuses a report
  without these two.
- `mutate` is only the source files the marked tests exercise (the marks list them). Name every one: a test judged on
  half the code it covers is judged wrong.
- Limiting the tests is safe in one direction only. A test in a file you left out that also notices is not seen, so a
  mark may be put back that could have gone. It never removes one that should stay.
- `ignorePatterns`: Stryker copies the repo. Leave out docs, native folders and assets. A large HTML file tripped the
  trial; `"disableTypeChecks": false` also avoids that.
- `tempDirName` must stay inside the project folder, or Jest cannot be found.
- `dryRunTimeoutMinutes: 2` makes a wrong setup fail fast.
- If the test script starts Node with flags, pass the same ones in `testRunnerNodeArgs`.
- `concurrency` about half the cores. Keep timeouts on: a break can make an endless loop.
- Stryker works on a copy, so the source is never changed. Keep its temp folder and reports out of git.
- Its default breaks already force a condition to true and to false, and empty a loop body.
- Vitest has its own runner plugin. A custom test environment may need its own setup for per-test coverage: see
  Stryker's page for your runner.

It loads the machine hard. Run one at a time, and not beside a build. For a large app, run it folder by folder and
pass every report to `verdict.js` with its own `--report`.

## Other languages

- **Java and Kotlin:** [PIT](https://pitest.org), with `fullMutationMatrix` and XML output, names every test that
  kills a break. Turn the XML into the plain matrix below.
- **C#:** [Stryker.NET](https://stryker-mutator.io/docs/stryker-net/introduction/) writes the same JSON shape. Check
  that it lists every killer before you trust it: break one line by hand and compare.
- **No tool that names every test that notices** (most Python, Go and Ruby setups), or the tool will not run: do it
  by hand, for the sample only. In a scratch worktree, for each marked test make 3 to 5 small breaks in the code it
  covers: flip a check, force it true, force it false, drop a return, change a value. After each, run the tests that
  reach that code with a time limit, write down every test that goes red, and undo the break. Hand breaks are fewer,
  so say so in the report.

## The plain matrix

```json
{
  "tests": [{ "id": "t1", "file": "tests/test_fee.py", "line": 4, "name": "test_vip_is_free" }],
  "breaks": [
    { "id": 1, "file": "fee.py", "line": 2, "what": "force the vip check false",
      "status": "killed", "killedBy": ["t1"], "coveredBy": ["t1"] }
  ]
}
```

`status` is `killed`, `survived`, `timeout` or `error`. `killedBy` holds every test that went red. `coveredBy` holds
every test that ran the line.

## Checked on a real app

On the 3 trial files, every test was given to `verdict.js`. It kept 11 of 25 and let 14 go. With those 14 removed, a
second run caught the same 95 of 100 breaks as before.

## Traps

- **"Proven" means proven for the breaks that were made, no more.** In that same trial, a test written for an old bug
  (a date rule that went wrong at a later hour) was among the 14: no small break copies that bug. So never feed
  unmarked tests to `verdict.js`. A test needs a reason from the marking AND the break test, and the always-keep rules
  win over both.

- A first-failure-only report makes one test look like the only catcher, or not a catcher at all. Name them all.
- A run with no time limit can hang on one endless loop for as long as you let it.
- A break that times out does not say which test caught it. `verdict.js` keeps at least one test that ran the line and
  says how many timed out: check those by hand before you call the test removable.
- A break in code that runs when a file loads has no per-test coverage. The tests that noticed it still count.
- A break no test noticed is a gap in the tests, not a reason to remove anything. Report the count.
- A suite that is red before the breaks makes every result meaningless. Start from green.
