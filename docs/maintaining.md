# Maintaining pi-agent-goal

Run checks from a repository checkout with Node.js `>=22.19.0` and npm (`npm ci`). For end-user issues, start with [troubleshooting](./troubleshooting.md).

## Compatibility baseline

- **Package version:** `2026.12.23` (see [CHANGELOG.md](./CHANGELOG.md))
- **Node.js:** `>=22.19.0`
- **Tested Pi host:** upstream Pi `1.11.0` (other host versions are unverified)

Pi supplies `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`, and `typebox` at runtime, so `package.json` uses `*` peer ranges as [Pi recommends](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/docs/packages.md#declare-dependencies). Development dependencies target `^1.11.0`.

Pi `1.11.0` pins `semver` `7.8.5`; this repository overrides it to `7.8.6` for local development to address an npm advisory. The override only applies when installing this repo directly—installing the published package leaves your Pi installation unchanged.

## Source layout

Published and local installs load `./extensions/index.ts` directly as TypeScript (there is no `dist/` build step).

| Area                                                  | File                                                   |
| ----------------------------------------------------- | ------------------------------------------------------ |
| Public package entry                                  | `extensions/index.ts` -> `extensions/pi-goal/index.ts` |
| Extension registration                                | `src/index.ts`                                         |
| `/goal` command parser and handlers                   | `src/commands.ts`                                      |
| Canonical `goal-state` reducer and branch loader      | `src/state.ts`                                         |
| Context section, compaction, and continuation runtime | `src/runtime.ts`                                       |
| Agent-callable tools and Codemode exposure            | `src/tools.ts`                                         |
| Read-only workspace-safe doc imports                  | `src/import.ts`                                        |
| Draft normalization and proposal helpers              | `src/goal-prep.ts`                                     |
| System prompt and transcript renderers                | `src/prompts.ts`                                       |
| Interactive TUI widget and formatting helpers         | `src/ui.ts`                                            |
| Shared types                                          | `src/types.ts`                                         |

## Intentional Codex parity gaps

These gaps are deliberate for this Pi-native extension:

- No Codex SQLite `thread_goals` table or app-server RPC compatibility (state lives in Pi session custom entries).
- No exact Codex token-budget or wall-clock accounting.
- No exact Codex goal menu or bottom-pane UI (Pi uses a compact active-goal widget plus `/goal status`).
- No general model tool that rewrites the goal objective, criteria, or constraints.
- No custom runtime model calls or project-trust config layer (goal work uses Pi's main agent turn and existing confirmations).
- No automated proof of live TUI lifecycle behavior—each release requires the manual terminal checklist below.

## Validation commands

Run the full suite before releasing:

```bash
npm run typecheck
npm run lint
npm run format
npm test
npm run test:coverage
npm pack --dry-run
npm run smoke:pi
npm run smoke:package
```

- `npm run smoke:pi` uses Pi's offline provider in a temporary workspace to verify approved imports, `complete_goal` final replies, and start/continuation sequencing in JSON mode.
- `npm run smoke:package` packs the tarball, installs it alongside Pi and Pi TUI `1.11.0`, checks the packaged entry point and `pi.changelogPath`, and runs `/goal`. Override versions with `PI_GOAL_PACKAGE_SMOKE_PI_VERSION` or `PI_GOAL_PACKAGE_SMOKE_PI_TUI_VERSION`.

## Package checks

Keep these invariants intact when changing files or docs:

- `package.json#files` includes only `extensions`, `src`, `README.md`, `docs`, and `LICENSE`.
- `package.json#pi.changelogPath` points to `./docs/CHANGELOG.md` and contains a `## [<version>]` section matching `package.json#version`.
- All internal docs links are relative so they work on GitHub and inside unpacked npm tarballs.
- Update `requiredFiles` in `tests/package-smoke.mjs` whenever packaged doc paths change.

## Manual TUI release checklist

Automated tests and SDK checks do not prove live terminal behavior. Before each release, verify these flows in a real Pi TUI session and attach the observed results (Pi version, Node version, commands, outcomes) to the release or pull request rather than embedding dated run logs in this guide:

1. Start Pi with the local checkout:

   ```bash
   pi --no-extensions -e ./extensions/index.ts
   ```

2. **Help and draft review:** Run `/goal` (usage renders, no model call). Run `/goal <objective>`, choose **Cancel** (nothing saved). Draft again, choose **Edit**, clear all criteria to confirm the editor stays open with your text and error message, add a criterion and source path, then choose **Start** (one fresh run gets the approved fields and the widget appears).
3. **Lifecycle controls:** Run `/goal start`, `/goal status`, `/goal pause` (widget hides), `/goal resume --start` (widget returns, one explicit handoff), `/goal complete --yes` (widget hides), and `/goal clear --yes`.
4. **Imports and quoting:** Import a markdown doc containing spaces/flags in its quoted path with `--start`, confirm the preview shows criteria, constraints, and start intent, then import a second doc into the active goal and confirm it merges without rewriting the objective.
5. **Compaction and branch navigation:** Update progress, trigger `/compact`, and confirm `/goal status` and the next turn's goal context stay intact. Run `/reload`, `/resume`, `/fork`, and `/tree` across branches with different goal states and verify each branch shows only its own state.
6. **Opt-in continuation and blockers:** Launch with `--goal-continuation --goal-continuation-max-turns 3`. Save a blocker via `update_goal_progress` (automatic continuation and `complete_goal` stop), clear it with `blocked: []`, confirm continuation stops on `no-progress` or the turn limit, and complete with evidence to verify the final reply prints.
7. **Non-interactive smoke:**

   ```bash
   pi --no-session --no-extensions -e ./extensions/index.ts -p /goal
   pi --no-session --no-extensions -e ./extensions/index.ts --goal-continuation -p /goal
   ```
