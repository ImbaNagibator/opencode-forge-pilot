# opencode-forge-pilot

A live supervision panel for [OpenCode](https://opencode.ai) v2. It shows what your agent is doing right now — tool calls, files, shell commands, risky actions, pending permissions, cost — plus a summary of the Forge contract and lesson state, with one-command ways to ask the agent to explain itself or stop it.

Part of the **Forge** family:

- [`opencode-forge-lessons`](https://github.com/ImbaNagibator/opencode-forge-lessons) — project lessons learned from corrections
- [`opencode-forge-contract`](https://github.com/ImbaNagibator/opencode-forge-contract) — spec-locked acceptance criteria
- [`opencode-forge-pilot`](https://github.com/ImbaNagibator/opencode-forge-pilot) — live session supervision panel (this repo)
- [`opencode-forge-graph`](https://github.com/ImbaNagibator/opencode-forge-graph) — local TS/JS code graph for impact, callers and traces
- [`opencode-forge-verify`](https://github.com/ImbaNagibator/opencode-forge-verify) — runs verification commands and records evidence on contract criteria
- [`opencode-forge-method`](https://github.com/ImbaNagibator/opencode-forge-method) — skill pack (brainstorm, plan, TDD, debug, review, finish, handoff, UI accessibility) wired into the Forge plugins
- [`opencode-forge-crew`](https://github.com/ImbaNagibator/opencode-forge-crew) — role subagents, `/crew-*` commands, enforced destructive-command guard and edit freeze

Pilot is independent: it works on its own and simply hides the contract, graph, verification or lessons sections when the sibling packages are not installed or have no state yet.

## What it does

**Dashboard panel.** `/pilot` (or palette → **Forge Pilot: open panel**) opens the `forge.pilot` session panel. It shows, for the current session:

- session status (`running` / `retrying` / `idle`), selected model, cost, and title;
- **Contract** — progress, spec and checklist from `.opencode/forge/contracts.json` (if `opencode-forge-contract` is installed and has an active contract for this session);
- **Verification** — the latest `forge_verify` run for this session from `.opencode/forge/verify.json`: `PASS` / `FAIL` / `TIMEOUT`, command, duration, criterion number and whether evidence was recorded (if `opencode-forge-verify` is installed);
- **Code graph** — file, symbol and call-edge counts with build time from `.opencode/forge/graph.json` (if `opencode-forge-graph` is installed and the graph has been built);
- **Lessons** — approved count and drafts awaiting review from `.opencode/forge/lessons.json` (if `opencode-forge-lessons` is installed);
- **pending permission requests**;
- **Activity** — the last 12 tool calls in this session with their status (`…` running, `✓` succeeded, `✗` failed) and a short detail (shell command, file path, pattern/query).

**Risk highlights.** Each activity row can carry a warning such as:

- shell: `rm -rf` / `rm -r`, `git push --force`, `git reset --hard`, `git clean -f`, `sudo`, `chmod -R 777`, `mkfs`, `dd if=`, `curl … | sh`, `npm/pnpm/yarn/cargo publish`, `DROP TABLE` / `TRUNCATE TABLE`, writes to `.env*`;
- files: any access to `.env*`, and edits/writes/deletes outside the project directory.

Risk assessment is advisory only — it highlights, never blocks.

**Quick actions.**

| Command | Effect |
|---|---|
| `/pilot` | Open the panel (must be in a session) |
| `/pilot explain` | Sends the session: *"Briefly explain what you are doing right now and why."* |
| `/pilot stop` | Interrupts the current session via `session.interrupt` |

The same actions are in the command palette as **Forge Pilot: open panel**, **Forge Pilot: ask the agent to explain**, and **Forge Pilot: stop the session**.

## Install

Install from npm:

```bash
opencode plugin add opencode-forge-pilot@latest
```

Or add it to the `plugins` array in `opencode.json` (or `opencode.jsonc`) — global (`~/.config/opencode/opencode.json`) or project-local:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "opencode-forge-pilot@latest"
  ]
}
```

`@latest` follows new releases; pin a version or range instead if you want stable updates. Config reloads live; no restart is needed. Run `/pilot` inside a session to open the panel.

The package has an intentionally empty server part so it installs through the same `plugins` list as its siblings; all functionality lives in the TUI part.

For local development, clone the repo, install dependencies and point OpenCode at the package directory:

```bash
git clone https://github.com/ImbaNagibator/opencode-forge-pilot.git ~/src/opencode-forge-pilot
cd ~/src/opencode-forge-pilot
npm install
```

```jsonc
"plugins": ["/Users/you/src/opencode-forge-pilot"]
```

Or symlink it into `.opencode/plugins/opencode-forge-pilot`.

## State

Pilot writes no files. Two files are read when they exist:

```text
<project>/.opencode/forge/contracts.json
<project>/.opencode/forge/lessons.json
<project>/.opencode/forge/graph.json
<project>/.opencode/forge/verify.json
```

The project root is the nearest ancestor containing `.git` or `.opencode` (falling back to the current directory). Pilot only needs two fields:

- `contracts[sessionID]` with `spec`, `criteria[]` (`text`, `done`, optional `evidence`) and optional `closedAt`; closed contracts are ignored;
- `lessons[]` with `status` (`approved` / `draft`), `title` and `body`;
- `graph.json` with `version: 1`, `builtAt`, `files`, `symbols` and `calls`; only the summary counts are read;
- `verify.json` with `runs[]` entries (`sessionID`, `command`, `success`, `timedOut`, `durationMs`, `criterion`, `recorded`, `at`); only the latest run for the current session is shown.

If the files are missing or malformed, the corresponding section is hidden/empty. Both files are re-read every 2 seconds while the TUI is open.

Activity is in-memory only: Pilot keeps the last 40 events per session for the lifetime of the TUI process and records them from the event stream while the plugin is loaded. It does not read session history that happened before the plugin started.

## Limits and notes

- The panel shows the current session's feed; other sessions accumulate their own last 40 events in memory.
- Cost and session status are read through the OpenCode TUI client (`data.session.*`); the feed refreshes on incoming events.
- Risk heuristics are pattern-based and can produce false positives (e.g. `rm -r` on a build folder). Treat them as a prompt to look, not a verdict.
- No checkpoint/rewind yet: `/pilot stop` interrupts, but rolling files back to an earlier point is planned as a follow-up.
- State reads assume the TUI and the OpenCode server share a filesystem (local sessions). Remote-server setups are not supported yet.

## Development

```bash
npm install
npm run typecheck
npm test
```

`src/pilot.ts` contains all pure logic (detail extraction, risk heuristics, summaries, formatting) and is covered by `node --test`. `src/tui.tsx` is the TUI part (`@opencode/plugin/tui`); `src/index.ts` is the empty server stub.

## License

MIT
