# Proving a built fix

Check the computer is calm first. A speed or load number from a busy computer is not proof.

| The fix is | Prove it by |
|---|---|
| a queue or lock for heavy jobs | A second job waits. `kill -9` of the holder frees it. Two that ask at the same moment run one after the other. A real push that waits as long as the limit still reaches the remote. |
| a worker cap | Run time and peak memory, both ways. |
| a cache change | Plant a real error and check it is still found. |
| stopping idle servers | One that is in use survives. |
| a disk clean-up | A dry run first, listing what it would delete. It never touches another project's things. |
| a change of habit or an app restart | Free memory, swap and disk before and after, from `now.js`. |

A fix with no proof is marked **not proven**, with why.
