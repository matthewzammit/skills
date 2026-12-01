# Setup

## 1. Read the repo

Read these, do not ask for them:

- **Stack and package manager:** `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Gemfile`.
- **Existing checks:** the scripts for tests, lint, typecheck, build and end-to-end tests; the CI workflow files
  (the commands CI runs are the commands to use); any single "validate" or "check" script.
- **How to run the app:** a dev server script, a simulator build, a docker compose file, a README section.
- **Hook system:** `.husky/`, `lefthook.yml`, `.pre-commit-config.yaml`, or a plain folder and `git config
  core.hooksPath`. Run `git config core.hooksPath` and look in `.git/hooks/` for hooks that are not `.sample`.
- **How agents sign commits:** `git log -20 --format=%B`, to see the co-author trailer text. The hook finds agent
  commits only by that trailer. When no recent commit carries one, say so: with no trailer, every commit counts
  as "not an agent commit", the report counts nothing and enforce never blocks. Then pick one: have the repo's
  verify skill add a trailer in step 4, or set `agentTrailer` to a line the agents already write.
- **Worktrees:** `git worktree list`. The marker and log live in the git common dir, so worktrees share them.
- **Source folders and runner:** the folders that hold the code (`src/`, `app/`, `lib/`, `cmd/`, `internal/`, a
  package per folder) and the tool that runs the checks (npm, make, cargo, go, pytest, gradle).

## 2. Ask the person

One message, short options with a default:

1. **Where does the config live?** Default: `.verify/config.json` in the repo (the team shares it). Or
   `~/.claude/verify-setup/<repo>/config.json`, for a repo you do not own. `<repo>` is the folder name of the
   main checkout, so linked worktrees find the same file.
2. **Which check is the full check?** Default: the single script that runs everything CI runs. It writes the
   marker. When none exists, offer to make one from the CI commands.
3. **What does "run the app and look" mean here?** Name the command and the tool: browser automation, a
   simulator, a local service call, the binary.
4. **Which paths need no checks?** Default: `**/*.md`, `docs/**`, `LICENSE`.
5. **Which trailer marks an agent commit?** Default: the co-author line you saw in the log. None in the log? Say
   that the hook will count nothing until agents write one, and offer the two fixes from section 1.

## 3. Write the config

Start from [templates/config.json](../templates/config.json). It is an npm example: replace each `command` with
the repo's real runner, each `paths` with its real source folders, and drop the `_about` line. Fill `checks` in
order, cheapest first:

```json
{ "token": "lint", "command": "npm run lint", "paths": ["src/**"] }
```

The same map for a Go repo:

```json
{ "token": "vet", "command": "go vet ./...", "paths": ["cmd/**", "internal/**", "go.mod"] },
{ "token": "test", "command": "go test ./...", "paths": ["**/*.go", "go.mod"] },
{ "token": "full", "command": "make ci && node .verify/mark-pass.js", "paths": ["**"] }
```

- `token`: a short lowercase word that goes in the stamp.
- `command`: what to run. Use `manual: true` and a `description` for a step the agent does by looking, such as running the app and reading the changed screen. It is never a job for the person.
- `paths`: globs (`**`, `*`, `?`, `{a,b}`). A check runs when any changed file matches. `["**"]` is every change.

Show the person the map as a table (path, checks, tokens) and wait for a yes. Leave `mode` as `observe`.

## 4. Install

Copy these from this skill's `scripts/` to `.verify/` in the repo: `verify-lib.js`, `plan.js`, `stamp-check.js`,
`mark-pass.js`, `summary.js`. Do not copy the `*.test.js` files.

Copy [templates/verify-skill.md](../templates/verify-skill.md) to `.claude/skills/verify/SKILL.md` (for other
agents, the folder they read skills from). Change the lines in step 3 to name the real run command. When the
agents write no co-author trailer, add one to its step 4 with the exact text `agentTrailer` matches.

Make the full check end with `node .verify/mark-pass.js` and only on success (`npm run validate && node
.verify/mark-pass.js`). A check that writes the marker on a failure makes the stamp a lie.

Wire the hook, the way the repo already does hooks:

| System | Wiring |
|---|---|
| Plain folder | `.githooks/commit-msg`: `#!/bin/sh`, the node guard below, then `node .verify/stamp-check.js "$1"`. Make it executable. Run `git config core.hooksPath .githooks`. |
| husky | `.husky/commit-msg`: the node guard below, then `node .verify/stamp-check.js "$1"` |
| lefthook | In `lefthook.yml`: `commit-msg: commands: { verify-stamp: { run: command -v node >/dev/null 2>&1 \|\| exit 0; node .verify/stamp-check.js {1} } }` |
| pre-commit | A local hook with `entry: node .verify/stamp-check.js`, `language: system`, `stages: [commit-msg]`, `pass_filenames: true`. Add `commit-msg` to `default_install_hook_types`. |

The node guard, first in a shell hook:

```sh
command -v node >/dev/null 2>&1 || { echo "verify: node not found, stamp not checked" >&2; exit 0; }
```

A git GUI or a machine with no `node` on its PATH would otherwise fail the hook and block every commit, even in
observe mode. With the guard the commit passes in every mode, enforce too, and says why. For pre-commit, point
`entry` at a small shell script in the repo that holds the guard and the node line.

Keep the existing hooks. Add the new line, never replace one.

**The plain folder needs care.** `core.hooksPath` is set in one clone only. Teammates, fresh clones and cloud
agents never run the hook, and it turns off every hook in `.git/hooks/`. So:

- Move any hook in `.git/hooks/` that is not `.sample` into `.githooks/`, or call it from the new hook, so it
  still runs.
- Commit `.githooks/`.
- Add `git config core.hooksPath .githooks` to the repo's setup or bootstrap script, so every clone gets it.
- The repo uses a hook manager (husky, lefthook, pre-commit)? Use its row above instead, and check that its
  install step runs in the repo's setup script, so each clone gets it.

The marker, log and block counts live in the git common dir, not the work tree, so nothing extra is committed.
The other side of that: the log and the report cover only the commits made in this clone and its worktrees.

**Sessions.** The block count is kept per session. The hook reads `VERIFY_SESSION`, then
`CLAUDE_CODE_SESSION_ID` (Claude Code sets it in the shell it runs, and git passes it on to the hook), then uses
`default`. Another agent may set nothing: every commit in the clone then shares the `default` session, so 2 blocks
from one agent release the next commit for any agent. Set `VERIFY_SESSION` to a value per agent run to keep them
apart.

## 5. Modes

Set `mode` in the config, or `VERIFY_MODE` for one run:

- `off`: does nothing.
- `observe` (default): logs each commit and never blocks.
- `enforce`: blocks an agent commit with no stamp, or one that names the full check without a marker. After 2
  blocks in one session, the next commit passes, so an agent never gets stuck. `Verified: none (reason)` always
  passes, by design: the report counts each `none`, and you read the reasons. With no `node` on the PATH, the
  node guard lets the commit pass with a warning.

The person chooses `enforce`, after a clean week in `observe`.

## 6. Trial

Run the new verify skill on a small real change, commit with a stamp, and read the last line of
`verify-log.tsv` in the git common dir (`git rev-parse --git-common-dir`). Its status column says `ok`.
