# Lessons

Each comes from a real run.

- Watch swap in use against RAM. "Memory free" read 34% with 20 GB of swap in use on a 24 GB computer. Swap used
  against swap total says little on macOS: the total grows as it fills.
- A limit per run (a test runner at half the cores) does not limit several runs. A gate that works only when an agent
  asks did not stop the next overload. The fix that holds sits inside the push hook and the build script.
- Do not block a job that is alone because swap is high: swap stays high long after the pressure ends.
- Use a lock the system frees when the process dies (`lockf`, `flock`), not a folder. Do not pass the lock on to the
  command, or a daemon it leaves behind keeps it.
- Two lines (native builds, checks) wait less than one: a 35 s push should not wait for a 7 min build.
- A nested job must not queue behind its own parent.
- Tests for a queue must not depend on short sleeps: they fail on the busy computer they are written for.
- A test that times out at high load and passes alone is a sign of the shortage, not a flaky test. Prove it by running
  it alone.
- The audit is a load too: one scan at a time, and no tests or builds to "measure" while the computer is busy.
- Apps that are not development tools can hold more memory than the builds. Name them: quitting them is free.
