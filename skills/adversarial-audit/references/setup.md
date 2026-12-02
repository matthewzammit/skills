# Setup

Once per repo. It writes the config that says where the record lives and how findings are filed and fixed.

## 1. Look

Find out, without asking:

- **The repo**: the remote and its host, the main branch, and whether the main branch takes direct pushes.
- **The stack**: mobile, web, backend, a library. Note every service the code calls, and whether its source can be
  read (a sibling repo, a vendored spec, a tool that reads it). A finding that leans on another service is checked
  there before it is believed.
- **The repo's own principles**: security, architecture, quality or design docs, `AGENTS.md`, `CLAUDE.md`, decision
  records (`docs/adr/`, a plans folder). A survey judges against them, and a recorded choice is not a finding.
- **Earlier audits**: a records folder from an earlier pass, tickets named "Security Audit pass N". The next pass
  takes the next number.
- **Tickets**: a tracker the repo already talks to (a CLI, an API script, `gh issue`).
- **Fixing**: how a change ships (branches, worktrees, checks, commit and PR rules), and how to run the app to check
  a fix. If `~/.claude/code-quality-review/<repo>/config.json` exists, read it: it already holds most of this.

Say in two or three lines what you found.

## 2. Ask

Ask only what is left, in one message, each with your pick first:

1. **Records**: the pass folder in the repo (pick: `docs/process/adversarial-audit/`) or another path.
2. **Tickets**: the tool, the exact commands to create and move one, and the epic name (pick:
   "Security Audit pass N"). Or "none": the report is the list.
3. **Models**: which model maps, surveys and disproves, and which builds fixes. Pick: the strongest model maps,
   surveys, disproves, plans and tests; a cheaper one builds only low-risk fixes.
4. **Test environment**: the only place a probe may go, and the test accounts. Pick: none; the audit reads code only.

## 3. Write the config

`~/.claude/adversarial-audit/<repo>/config.json`. Leave out a key the repo has no use for. Values in the person's
words are followed as written.

```json
{
  "repo": "owner/name",
  "mainBranch": "main",
  "stack": "one line",
  "records": "docs/process/adversarial-audit",
  "principles": ["docs/security.md", "docs/architecture.md"],
  "otherServices": [{ "name": "api", "source": "how to read its code, or \"none\"" }],
  "nextPass": 1,
  "tickets": {
    "tool": "GitHub Issues",
    "create": "gh issue create --title \"<Area>: <what>\" --body-file <file> --label security-audit",
    "move": "gh issue comment <id> --body \"<text>\"",
    "epic": "Security Audit pass N"
  },
  "models": { "survey": "strongest", "disprove": "strongest", "build": "cheaper for low-risk fixes" },
  "fixing": "how a change ships, or \"use code-quality-review\"",
  "testEnvironment": "none",
  "deltaBudget": 2,
  "weekly": { "via": "weekly-audit" }
}
```

`deltaBudget` is the most areas a delta pass reads in full in one run. `weekly` is written by
[routine.md](routine.md): `{ "via": "weekly-audit" }`, a task (`{ "schedule", "where", "taskId" }`) or
`{ "declined": "YYYY-MM-DD" }`.

## 4. The weekly delta pass

A delta pass needs the ledger a full pass writes. With a ledger already in the records folder, follow
[routine.md](routine.md) now. Without one, say the weekly pass is offered at the end of the first full pass.

Done when: the config is written and the person has seen it.
