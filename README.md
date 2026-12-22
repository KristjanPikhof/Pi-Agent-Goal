# Pi Agent Goal

Pi Agent Goal adds persistent `/goal` workflows to Pi. Use it to set a long-running objective, import context from docs, track progress, keep state aligned with branch history, and start agent work only when you ask for it.

Repository: [`KristjanPikhof/Pi-Agent-Goal`](https://github.com/KristjanPikhof/Pi-Agent-Goal)

## Compatibility

Use upstream Pi `1.11.0` and Node.js `>=22.19.0` with `pi-agent-goal` `2026.12.22`. See the [changelog](docs/CHANGELOG.md) for what changed.

Pi supplies the coding agent, TUI and TypeBox. The package uses `*` peer ranges as [Pi recommends](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/docs/packages.md#declare-dependencies). The SDK tests and installed package checks target Pi `1.11.0`. Other host versions are unverified.

## Quick start

```bash
pi install npm:pi-agent-goal
pi
```

Then run:

```text
/goal
```

With no saved goal, `/goal` shows help. To create one interactively:

```text
/goal Review the checkout changes. Report regressions with file locations, or say if you found none. Do not edit files.
```

Pi asks the chat agent to draft an objective and acceptance criteria. For this example, check that the draft asks for a report and keeps the restriction on edits. Choose Edit to correct the draft, Start to save it and begin work, or Cancel to discard it.

If a goal already exists, start one explicit agent handoff with:

```text
/goal start
```

## Non-interactive starts

Plain non-interactive `/goal <objective> --start` does not save or start work by itself. It only queues the agent-mediated draft/review path, which still needs `propose_goal_draft` and review before persistence.

Use an already-approved path when a non-interactive run should begin immediately:

```bash
pi -e npm:pi-agent-goal -p "/goal import docs/prd.md --yes --start"
pi -c -e npm:pi-agent-goal -p "/goal resume --start"
```

The second command reopens the most recent session in this directory. It needs a paused goal. To import a path that contains spaces or flag names, quote the whole path: `/goal import "docs/Phase  1 --start notes.md" --yes`. Only flags outside the quotes count.

## Install options

| Need                  | Command                                       |
| --------------------- | --------------------------------------------- |
| Global install        | `pi install npm:pi-agent-goal`                |
| Project-local install | `pi install -l npm:pi-agent-goal`             |
| One-off run           | `pi -e npm:pi-agent-goal`                     |
| Local checkout run    | `pi --no-extensions -e ./extensions/index.ts` |

See [`docs/setup.md`](docs/setup.md) for settings.json examples and local development links.

## Commands

| Command                                 | What it does                                                                                                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/goal`                                 | Show help or the current goal summary.                                                                                                                                                                                                                          |
| `/goal <objective> [--start]`           | Ask the chat agent to draft a reviewable goal with `propose_goal_draft`. Interactive Start saves and queues one handoff. Edit opens the draft editor. Cancel saves nothing. Recognized flags such as `--replace` and `--start` are stripped from the objective. |
| `/goal start`                           | Queue one explicit handoff for the current active goal. This is not automatic continuation.                                                                                                                                                                     |
| `/goal status`                          | Show objective, status, criteria, constraints, source docs, progress, blockers, and next commands.                                                                                                                                                              |
| `/goal import <path> [--yes] [--start]` | Import a markdown/text PRD file or docs folder. Creates a goal when none exists. Merges docs, constraints, and criteria into an existing active goal without rewriting the objective. Non-interactive mode needs `--yes`; add `--start` to begin immediately.   |
| `/goal edit`                            | Edit the objective and acceptance criteria in the interactive UI. Non-interactive mode should use `/goal <objective> --replace`.                                                                                                                                |
| `/goal pause`                           | Pause the goal and stop goal system context, continuation, completion, and progress updates.                                                                                                                                                                    |
| `/goal resume [--start]`                | Reactivate a paused goal. Add `--start` for an immediate non-interactive handoff.                                                                                                                                                                               |
| `/goal complete [--yes]`                | Mark an active goal complete.                                                                                                                                                                                                                                   |
| `/goal clear [--yes]`                   | Clear the current goal and hide goal UI.                                                                                                                                                                                                                        |

## How plain goal review works

During drafting, Pi Agent Goal allows only `propose_goal_draft`. The agent can open one review. It cannot run commands or edit files in that turn, even if it sends several tool calls together.

Before choosing Start, check these fields:

- **Objective:** What should the agent deliver? Keep limits such as "Do not edit files" explicit.
- **Source paths:** Add missing files or remove guesses, one path per line. These are references. Use `/goal import` to read documents and extract requirements.
- **Acceptance criteria:** How will you know the work is done? For "make startup faster", compare startup times under the same conditions. Remove any target you didn't ask for.

The editor keeps your text if you leave the objective blank or remove all criteria. Correct the error and review the updated draft. Start saves the reviewed fields and queues one fresh run. If interrupted, check `/goal status` and use `/goal start` to start the saved goal.

A prose reply saves nothing. If Pi cannot open the review UI, the tool returns `review_ui_unavailable` and saves nothing.

For `/goal import`, check the confirmation for the objective, source files, up to three criteria and three constraints, and whether `--start` will begin work immediately.

## Model tools

The extension exposes narrow tools on purpose:

- `get_goal`, read current goal state and source paths.
- `create_goal`, create an already-approved goal only when `explicit_request` is true and no goal exists.
- `propose_goal_draft`, open the Start/Edit/Cancel review flow for agent-drafted `/goal` proposals.
- `complete_goal`, finish an active goal with evidence for the objective and each criterion. Saved blockers must be cleared first. The agent can then give you the requested result.
- `update_goal_progress`, replace only the progress fields supplied. Include all completed items when updating `done`. Use `blocked: []` once all blockers are resolved.

You can still mark an active goal complete yourself with `/goal complete`. The evidence and blocker checks apply to the model tool.

In Codemode, scripts can call `update_goal_progress` and read `{ goal, sourcePaths }` from `await tools.get_goal({})`. With no goal, the result is `{ goal: null, sourcePaths: [] }`. The model calls the other three tools directly, even in Codemode-only sessions.

Expected denials, such as no active goal or missing authorization, return `details.status: "refused"`. Invalid input and unexpected failures raise tool errors.

## State and autonomy

Canonical state is stored as Pi session custom entries of type `goal-state`. The extension reconstructs state from `ctx.sessionManager.getBranch()`, so forks, `/tree`, reload, and resume follow the selected branch instead of a global latest value.

Pi summarizes the conversation during compaction. For work on an active goal, the extension builds one `goal` system-prompt section from the selected branch. It includes the objective, criteria, constraints, source briefs and progress. Replacement drafts use the old objective only for reference. The extension filters legacy hidden `goal-context` messages on resume.

`/goal start` and `--start` queue one explicit handoff. They do not enable background work.

Automatic continuation is separate and opt-in:

```bash
pi -e npm:pi-agent-goal --goal-continuation
pi -e npm:pi-agent-goal --goal-continuation --goal-continuation-max-turns 3
```

Pi must finish the run successfully and have no messages waiting. An abort, final error or cancelled review stops the handoff. Automatic work stops when the goal changes, a turn makes no progress, or the turn limit is reached (default: three).

Saved blockers also stop automatic work. Check `/goal status` for what the agent needs. Supply it in chat so the agent can clear the blocker. You can still run `/goal start` explicitly.

## Known Codex parity gaps

These gaps are intentional for this Pi-native release:

- no Codex SQLite `thread_goals` table or app-server RPC compatibility,
- no exact Codex token budget or wall-clock accounting,
- no exact Codex goal menu or bottom-pane UI,
- no general model `update_goal` tool,
- no automated proof of live TUI lifecycle behavior.

Each release requires a [live terminal check](docs/acceptance-criteria.md#manual-session-lifecycle-smoke-checklist). See the [Pi 1.11.0 observations](docs/acceptance-criteria.md#terminal-results-for-20261222) for this version.

## Troubleshooting

| Symptom                                  | Fix                                                                                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Import path is outside the workspace     | Run from the workspace root or move the file inside it. Realpaths are checked, including symlink escapes.                                           |
| Import requires `--yes`                  | Non-interactive mode cannot confirm. Review the source, rerun with `--yes`, and add `--start` only if work should begin immediately.                |
| Directory import has too many docs       | Narrow the path or raise `maxFiles` in code/tests. Import fails rather than silently truncating.                                                    |
| Replacement fails non-interactively      | Use `/goal <objective> --replace` to authorize the replacement draft. It still saves only after review unless you use an approved persistence path. |
| `/goal edit` fails                       | The editor is interactive-only. Use `/goal <objective> --replace` instead.                                                                          |
| Draft queued but no review appears       | The chat agent must call `propose_goal_draft`. A prose answer saves nothing.                                                                        |
| `review_ui_unavailable`                  | Run the review path in the Pi TUI, or use an explicitly approved `create_goal` request.                                                             |
| Continuation does not start              | Launch with `--goal-continuation`, check `/goal status` for blockers and wait for Pi to finish processing input.                                    |
| Goal looks stale after branch navigation | Run `/goal status`; state is reconstructed from the selected branch.                                                                                |

## Local verification

Canonical release checks are listed in [`docs/acceptance-criteria.md`](docs/acceptance-criteria.md#validation-commands).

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

## More docs

- [`docs/README.md`](docs/README.md), doc map and release notes.
- [`docs/setup.md`](docs/setup.md), install and local development.
- [`docs/implementation.md`](docs/implementation.md), architecture and behavior reference.
- [`docs/acceptance-criteria.md`](docs/acceptance-criteria.md), acceptance status, test matrix, and manual smoke checklist.

## License

MIT. See [`LICENSE`](LICENSE).
