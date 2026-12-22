# Goal reference

Complete reference for `/goal` commands, flags, imports, model tools, branch state, and continuation rules. For step-by-step usage, see [workflows](./workflows.md).

## Commands

| Command                                   | What it does                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `/goal`                                   | Show command usage, or a short summary of the current goal.                                       |
| `/goal <objective> [--replace] [--start]` | Ask the chat agent to draft a reviewable goal via `propose_goal_draft`.                           |
| `/goal start`                             | Queue one explicit follow-up turn for the active goal.                                            |
| `/goal status`                            | Show objective, status, criteria, constraints, progress, blockers, source docs, and next actions. |
| `/goal import <path> [--yes] [--start]`   | Import a markdown/text file or docs folder into a new or active goal.                             |
| `/goal edit`                              | Edit the objective and acceptance criteria in the interactive editor.                             |
| `/goal pause`                             | Pause the active goal.                                                                            |
| `/goal resume [--start]`                  | Reactivate a paused goal.                                                                         |
| `/goal complete [--yes]`                  | Mark an active goal complete.                                                                     |
| `/goal clear [--yes]`                     | Clear the current goal and hide the goal widget.                                                  |

### Command flags and rules

- **Recognized flags:** `--yes` (`-y`), `--replace`, and `--start`. Unquoted flags are stripped from plain objectives; quoted text and internal whitespace are preserved.
- **During an active run:** Mutating commands suppress any pending automatic start or continuation right away, wait for Pi to go idle, and re-read branch state before saving. `/goal` and `/goal status` leave the current run untouched.
- **Replacement:** Replacing an existing goal asks for confirmation interactively or requires `--replace` non-interactively. Replacement creates a new `goalId`.
- **Non-interactive `/goal edit`:** The editor requires interactive UI. Use `/goal <objective> --replace` instead.
- **Non-interactive starts:** Plain `/goal <objective> --start` only queues drafting/review. Use `/goal import <path> --yes --start` or `/goal resume --start` for immediate non-interactive execution.

## Draft review rules

Plain `/goal <objective>` requests are drafted by the agent through `propose_goal_draft` and saved only after you choose **Start**:

- During drafting, the extension blocks every tool call except the first `propose_goal_draft`, even when the model sends several tool calls in one batch.
- A prose reply saves nothing.
- If Pi cannot open the review UI (such as in print or JSON mode), `propose_goal_draft` returns `review_ui_unavailable` and saves nothing.
- Proposals and edits require a non-empty objective (at most `4000` characters) and at least one non-blank acceptance criterion.
- Approved source paths are stored as `manual` references without reading the files. Cancelling the editor restores the last valid proposal; cancelling review leaves existing goal state unchanged.
- When you choose **Start**, Pi saves the reviewed fields and queues one fresh agent turn with the normal toolset.

## Import extraction and safety

`/goal import` reads local documentation without modifying any files.

### Supported files and limits

| Rule                    | Value                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| Supported extensions    | `.md`, `.markdown`, `.txt`                                                                   |
| Max file size           | `256 KiB` (`DEFAULT_IMPORT_MAX_FILE_BYTES`)                                                  |
| Max files per directory | `25` (`DEFAULT_IMPORT_MAX_FILES`)                                                            |
| Directory overflow      | Fails with an error instead of silently truncating                                           |
| Ignored directories     | `.git`, `.trekoon`, `node_modules`, `dist`, `build`, `coverage`, `.next`, `.turbo`, `vendor` |

### Extracted sections

Markdown headings are matched case-insensitively to build a compact source brief:

| Field               | Recognized headings                                                           |
| ------------------- | ----------------------------------------------------------------------------- |
| Objective           | `Objective`, `Goal`, `Problem`, `Problem Statement`, `Summary`                |
| Constraints         | `Constraints`, `Non-Goals`, `Non Goals`                                       |
| Acceptance criteria | `Acceptance Criteria`, `Acceptance`, `Definition of Done`, `Success Criteria` |
| Risks               | `Risks`, `Risk`, `Mitigations`                                                |
| Open questions      | `Open Questions`, `Questions`                                                 |

Referenced file paths are also extracted, along with a content hash for each imported file.

### Safety and merge rules

- **Workspace boundary:** Relative paths resolve inside the workspace and both workspace and target are verified with `realpath`. Symlinks pointing outside the workspace are rejected for files and directories.
- **Validation:** Missing, unreadable, binary, oversized, unsupported, or out-of-workspace targets return explicit errors.
- **Quoting:** Only separate, unquoted tokens count as flags. Leading `-` and `@` characters, repeated spaces, and Unicode spaces are preserved.
- **Merging:** Importing into an active goal merges by path (the newer hash and brief win for the same path) and deduplicates constraints and criteria without rewriting the existing objective.
- **Confirmation:** Interactive mode previews the objective, source files, up to three criteria and three constraints (with remaining counts), risks, open questions, and `--start` status. Non-interactive mode requires `--yes`.

## Model tools

The extension exposes narrow tools on purpose; there is no general tool for the model to silently rewrite an objective, criteria, or constraints.

| Tool                   | Purpose and boundaries                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `get_goal`             | Read the current goal state and source paths.                                                  |
| `create_goal`          | Create an already-approved goal only when `explicit_request` is `true` and no goal exists.     |
| `propose_goal_draft`   | Open the interactive Start/Edit/Cancel review flow for `/goal` drafts.                         |
| `update_goal_progress` | Replace only the supplied progress fields on an active goal; omitted fields keep their values. |
| `complete_goal`        | Finish an active goal with non-blank evidence and no saved blockers.                           |

### Progress and completion semantics

- **Progress lists replace the saved list:** Send all completed items when updating `done`, pass `current: ""` to clear the current step, and pass `blocked: []` once all blockers are resolved.
- **Completion checks:** `complete_goal` requires an active goal, non-blank evidence covering the objective and criteria, and zero saved blockers. After it succeeds, the turn stays open so the agent can deliver its final reply. Users can still complete manually with `/goal complete`.
- **Refusals vs. errors:** Expected policy denials (such as `permission_denied`, `goal_exists`, `no_goal`, `goal_inactive`, or `already_complete`) return `details.status: "refused"`. Invalid arguments and unexpected failures throw tool errors.
- **Codemode exposure:** Scripts can call `update_goal_progress` and read structured `{ goal, sourcePaths }` data from `await tools.get_goal({})` (`{ goal: null, sourcePaths: [] }` when no goal exists). `create_goal`, `propose_goal_draft`, and `complete_goal` stay `model-only` so the model calls them directly.

## State, context, and compaction

- **Storage:** Every mutation appends a `goal-state` custom entry to the Pi session. State is reconstructed from `ctx.sessionManager.getBranch()`, keeping `/fork`, `/tree`, `/reload`, and `/resume` scoped to the selected branch.
- **Statuses:** `active`, `paused`, and `complete`. Complete goals are terminal until cleared or replaced. Paused goals do not inject goal context or accept progress updates, completion, or continuation.
- **Stale ID protection:** Replacing a goal generates a new `goalId`; later events targeting an older `goalId` are ignored.
- **System prompt:** On active goal turns, the runtime adds one `goal` system-prompt section containing escaped `<goal_context>` data (objective, status, criteria, constraints, source briefs, and progress). Replacement drafts omit the previous goal's active instructions and include the old objective only for reference. Legacy hidden `goal-context` messages are filtered out on resume.
- **Compaction:** Pi runs its native compaction. Because canonical state lives in `goal-state` entries, `/goal status` and the next turn's `goal` system-prompt section stay accurate after repeated compactions.

## Continuation

Automatic continuation is opt-in and disabled by default.

| Flag                            | Default | Description                                          |
| ------------------------------- | ------- | ---------------------------------------------------- |
| `--goal-continuation`           | `false` | Enable automatic idle continuation for active goals. |
| `--goal-continuation-max-turns` | `3`     | Maximum automatic continuation turns per goal.       |

Continuation decisions are finalized on Pi's `agent_settled` event and logged in `goal-continuation` session entries. A follow-up turn is queued only when **all** of the following hold:

1. `--goal-continuation` is enabled.
2. The last run completed normally (no abort, terminal error, or cancelled review).
3. The selected branch has an active goal with no saved blockers.
4. Pi is idle with no pending user messages.
5. No continuation is already queued or running.
6. The per-goal turn limit has not been reached.
7. The previous automatic turn changed at least one progress field (saving identical values stops with `no-progress`).
8. The active `goalId` still matches after re-reading branch state.

## UI and terminal display

- **TUI mode:** Shows a compact active-goal widget (status, objective, criteria count, blockers, current work). No legacy footer status is rendered.
- **Non-TUI hosts (RPC, JSON, print):** Degrade cleanly to plain-text status and actionable error messages naming the next command or flag.
- **Transcript formatting:** Pi stores full drafting, start, and continuation prompts in the session; the markdown transformer displays your original prompt text in the terminal and condenses handoff prompts to short labels. During drafting, tool output shows `Drafting goal…` until arguments finish, then collapses after review (press `Ctrl+O` to expand).
