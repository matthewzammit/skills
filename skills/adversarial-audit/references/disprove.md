# Try to disprove every finding

The surveyor wants its finding to be real. The disprover wants it to be wrong. Use a fresh helper that did not
write the finding, and give it the code, not the surveyor's argument.

## How

For each candidate, look for the guard that stops it:

1. **Callers**: does every path to the flaw pass through a check first?
2. **The layer in front**: middleware, a router, a wrapper, a schema or a type that rejects the bad input.
3. **Locks and order**: a mutex, a single-flight guard, a queue, a stamp that drops a late answer.
4. **Config**: a flag, an environment value or a platform setting that turns the path off.
5. **The other service**: when the finding depends on what a server, a library or the OS does, read that source or
   its docs. Never assume a server checks, or fails to check.

## Verdicts

| Verdict | When | What happens |
|---|---|---|
| CONFIRMED | No guard found, and an exact trigger reaches the flaw | Goes to the report. |
| DROPPED | A guard stops it | Leaves the report. The record names the guard (file:line), so the next pass does not find it again. |
| UNVERIFIED | One link cannot be read (another team's server, a closed library) | Goes to the report marked so, with exactly what could not be checked and who can check it. |

## Probes

A request that proves a finding is the strongest evidence, and the most dangerous. Only against the test
environment in the config, only with its test accounts, never a write that cannot be undone. When a probe needs the
person's own token, write the exact request and let the person run it; the agent never holds the token.

## Rules

- A finding with no exact trigger is DROPPED, however bad it sounds.
- Severity is set here, after the trigger is known, not by the surveyor.
- Two findings with the same root cause become one, with both triggers.
