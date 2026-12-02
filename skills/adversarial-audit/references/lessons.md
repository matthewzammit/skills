# Lessons

Each one is a mistake a real pass made or nearly made, and the rule that prevents it.

- **Give the plain summary unasked.** The first pass handed over a precise report, and the person then had to ask
  for a short version to explain the work to the team. Step 5 now always ends with it.
- **Number the passes.** "Security Audit" with no number leaves the next audit nowhere to go, and findings get filed
  twice. "Security Audit pass N", counted from 1, with the earlier passes read first.
- **A backend claim needs the backend's code.** A finding that says "the server does not check this" is a guess
  until the server's source or a probe says so. When the tool that reads it is down, mark the finding UNVERIFIED;
  do not wait, and do not upgrade it.
- **Structural fixes hide decisions.** One finding (cached reads not keyed by the current profile) needed two
  product choices before a line was written. Asking them as numbered options let the person answer in four
  characters.
- **Look again around each fix.** That same fix turned up a second path, a background warm-up, that followed the
  old owner of the state. The audit had not seen it; reading next to the change did.
- **Too many agents can crash the machine.** A long run, beside other sessions on the same computer, used too much
  and crashed. Afterwards: one heavy job at a time, capped test workers, one device, and a check of the worktree
  before going on.
- **One ticket, one PR, cut from fresh main.** Small PRs merged in the Top 5 order were easy to review and never
  conflicted with each other.
- **Overnight means decide and write it down.** A person who leaves a run going wants finished work in the
  morning, not questions. Every choice made for them goes in the PR body and the final summary.
