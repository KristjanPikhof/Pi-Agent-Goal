# Pi `/goal` implementation

The extension makes long-running objectives explicit, branch-aware, and safe across compaction, reloads, resumes, and optional continuation. It uses Pi session primitives instead of a separate database.

## Compatibility baseline

Release `2026.12.22` requires Node.js `>=22.19.0`. The SDK and installed package tests target upstream Pi `1.11.0`.

Pi supplies `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui` and `typebox` through wildcard peer dependencies. The development ranges for Pi packages start at `^1.11.0`. The package test installs the exact baseline versions and checks the entry point and `pi.changelogPath` in the tarball.

## Module map

| Area                             | File                          |
| -------------------------------- | ----------------------------- |
| Extension entry                  | `src/index.ts`                |
| State reducer and reconstruction | `src/state.ts`                |
| `/goal` command                  | `src/commands.ts`             |
| UI helpers                       | `src/ui.ts`                   |
| Docs import                      | `src/import.ts`               |
| Model tools                      | `src/tools.ts`                |
| Runtime hooks                    | `src/runtime.ts`              |
| Prompt rendering                 | `src/prompts.ts`              |
| Public package entry             | `extensions/index.ts`         |
| Nested extension entry           | `extensions/pi-goal/index.ts` |

The package manifest points Pi at `./extensions/index.ts`.

## State model

Every mutation appends a Pi custom session entry with custom type `goal-state`. Current state is reconstructed from `ctx.sessionManager.getBranch()`, not from all session entries. That keeps `/tree`, forks, reload, and resume tied to the selected branch.

Supported statuses:

```typescript
type GoalStatus = "active" | "paused" | "complete";
```

Supported events: `create`, `replace`, `edit`, `pause`, `resume`, `clear`, `complete`, `progress`, and `import-docs`.

Important rules:

- Replacing a goal creates a new `goalId`.
- Later mutations for stale IDs are ignored.
- Complete goals are terminal until cleared or replaced.
- Paused goals can resume, report status, or clear, but do not receive goal system context, progress updates, completion, or continuation.
- Objectives are trimmed, non-empty, and limited to 4000 characters.

## Command behavior

| Command                                 | Behavior                                                                                                                                                                                                                                                                                                              |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/goal`                                 | Show usage or the current summary.                                                                                                                                                                                                                                                                                    |
| `/goal <objective> [--start]`           | Strip recognized flags, confirm replacement when needed, then ask the chat agent to call `propose_goal_draft` exactly once. Nothing is saved until review completes. Interactive review offers Start, Edit, and Cancel. Non-interactive replacement requires `--replace`, but plain text still needs the review path. |
| `/goal start`                           | Queue one follow-up prompt for the existing active goal. Rejects missing, paused, complete, or changed goals.                                                                                                                                                                                                         |
| `/goal status`                          | Show objective, criteria, constraints, progress, blockers, source docs, and next commands.                                                                                                                                                                                                                            |
| `/goal import <path> [--yes] [--start]` | Import a supported file or folder. Creates a goal when none exists. Merges docs, constraints, and criteria into an existing active goal without replacing the objective. Paused or complete goals reject import. Non-interactive mode requires `--yes`; add `--start` to begin immediately.                           |
| `/goal edit`                            | Open the interactive editor. Non-interactive mode returns an actionable fallback.                                                                                                                                                                                                                                     |
| `/goal pause`                           | Set an active goal to paused.                                                                                                                                                                                                                                                                                         |
| `/goal resume [--start]`                | Reactivate a paused goal. Complete goals must be cleared or replaced.                                                                                                                                                                                                                                                 |
| `/goal complete [--yes]`                | Mark an active goal complete.                                                                                                                                                                                                                                                                                         |
| `/goal clear [--yes]`                   | Clear current goal state.                                                                                                                                                                                                                                                                                             |

If you issue a mutating command during a run, it suppresses the next automatic start or continuation immediately. The command waits for Pi to finish the current work and reads the selected branch again before saving. `/goal` and `/goal status` leave the run alone.

## Plain goal review

Plain goal text is a drafting request. The command preserves internal spacing, line breaks and quoted examples when removing flags. `renderGoalAgentDraftingPrompt` asks for the requested outcome, explicit limits, observable acceptance criteria and literal source paths. A replacement draft includes the old goal for reference and asks the model to carry requirements forward only at the user's request.

`normalizeProposal` validates both the tool proposal and each edit. It requires a valid objective and at least one nonblank criterion. An invalid edit reopens with the error and the user's text. Cancelling the editor restores the last valid proposal. Cancelling review leaves the saved goal untouched.

Start saves only the approved objective, criteria and source paths. Each path becomes a `manual` reference without opening the file. The draft's optional `description` is never saved. After approval, `/goal edit` changes only the objective and criteria.

In non-interactive `-p` runs, `/goal <objective> --start` only queues this draft/review path. For immediate non-interactive work, use:

```text
/goal import docs/prd.md --yes --start
/goal resume --start
```

`create_goal` only saves an explicitly approved goal. Use `/goal start` to start work on a saved goal.

## Import safety

Only separate, unquoted tokens count as flags. Both `/goal import "docs/plan --yes draft.md"` and `/goal import docs/plan" --yes draft".md` require confirmation. The parser preserves internal whitespace, Unicode spaces, and leading `-` and `@` characters. All paths go through the same workspace checks.

`/goal import` accepts `.md`, `.markdown`, and `.txt` files. Directory import scans supported docs, skips generated/vendor directories, enforces file count and size limits, and fails on overflow instead of silently truncating.

Import extracts:

- objective,
- constraints,
- acceptance criteria,
- risks,
- open questions,
- referenced source paths,
- source document hash and compact brief.

Path checks are strict. Relative paths resolve inside the workspace first, then workspace and target are checked with `realpath`. Symlinks that escape the workspace are rejected for files and directories. Missing, unreadable, unsupported, binary, oversized, or out-of-workspace paths return clear errors. Imported docs are read-only inputs.

Unless `--yes` skips confirmation, the preview shows the new or retained objective, source files, up to three incoming criteria and three constraints, counts of remaining items, risks and open questions, and any `--start` request. The preview limit does not affect what gets saved.

Imports merge by path, with the new hash and brief winning for the same path. Constraints and criteria dedupe. Existing objectives are not rewritten.

## Model tools

| Tool                   | Boundary                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_goal`             | Read current state and source paths.                                                                                                                                                              |
| `create_goal`          | Requires `explicit_request: true` and no existing goal. This is for already-approved persistence, not plain `/goal` drafting.                                                                     |
| `propose_goal_draft`   | Requires objective and at least one acceptance criterion. Opens Start/Edit/Cancel review and saves only after Start. Returns `review_ui_unavailable` and saves nothing when review UI is missing. |
| `complete_goal`        | Requires an active goal, nonblank evidence and no saved blockers. Returns the evidence so the model can give a final answer.                                                                      |
| `update_goal_progress` | Replaces the supplied progress fields on an active goal. Omitted fields keep their values.                                                                                                        |

The model must check the objective and each criterion. The extension checks that evidence contains text and records it in the completion event. It cannot verify the claims in that text. A successful `complete_goal` leaves the turn open for the final reply. Manual `/goal complete` requires an active goal and user confirmation or `--yes`.

Progress lists replace the full saved list. Send all completed items in `done`, use `current: ""` to clear the current step, and send `blocked: []` after resolving the last blocker.

Tool policy denials return soft refusals with `details.status: "refused"` and a reason such as `permission_denied`, `goal_exists`, `no_goal`, `goal_inactive`, or `already_complete`. Invalid schema data and unexpected runtime failures are hard errors.

`create_goal`, `propose_goal_draft` and `complete_goal` use Pi's `model-only` exposure. Codemode scripts can call `update_goal_progress` and `get_goal`. The latter declares a read-only hint and an output schema. Its `structuredContent` includes `sourcePaths` and either `goal: null` or a goal with ID, objective, status, criteria, constraints and progress.

## System context and compaction

The runtime adds the `goal` system-prompt section for active goals. It skips paused, complete and cleared goals. It recognizes a draft when Pi starts the drafting prompt, so an input hook that consumes the request cannot affect the next run. Replacement drafts include the previous objective for reference and suppress automatic continuation, even if the model replies in prose.

The `tool_call` hook allows only `propose_goal_draft` during drafting. Pi can run an entire batch even if one call requests termination. The hook blocks other tools, including file writes and Codemode, before review and blocks every later call in the batch after review. The next run keeps Pi's normal tool selection.

For active work, the prompt puts escaped goal data inside `<goal_context>` and instructions outside it. It asks the model to compare saved progress with current evidence, then work on an unmet requirement, record a blocker or finish with evidence. For a review, reporting findings satisfies the request even when issues remain. The user's latest request takes priority.

The runtime still removes legacy `goal-context` messages from resumed sessions so old hidden entries cannot duplicate or override the current system section.

Pi handles compaction, including previous summaries, conversation history and custom instructions. The extension reads `goal-state` entries on the selected branch even after repeated compactions. `before_agent_start` builds one section with the current objective, status, criteria, constraints, source briefs, progress summary, completed items, current work and blockers.

## Start handoff and continuation

`/goal start` and `--start` queue one explicit follow-up prompt for the current active `goalId`. They do not enable recurring idle work and do not bypass paused or complete states.

When a user chooses Start, `propose_goal_draft` saves the proposal and records its ID for the end of the run. Sending work from inside the tool would reuse the drafting prompt. The runtime starts a fresh run only if the saved ID is still active, Pi is idle and no input is waiting. A review takes priority over automatic continuation, including when the user declines it.

In print and JSON modes, Pi can exit as soon as the command returns. `sendUserMessage` returns while Pi still checks input and authentication. The command listens for `before_agent_start` before waiting for idle. If no run starts, it stops waiting for that event after ten seconds. An active run can take as long as it needs.

Automatic continuation is disabled by default. Enable it with:

```bash
pi --no-extensions -e ./extensions/index.ts --goal-continuation
```

Optional cap:

```bash
pi --no-extensions -e ./extensions/index.ts --goal-continuation --goal-continuation-max-turns 3
```

Continuation queues only when:

- the flag is enabled,
- the current branch has an active goal with no saved blockers,
- Pi is idle,
- no pending user messages exist,
- no continuation is already queued or running,
- the max-turn cap is not reached,
- the goal ID still matches after re-read.

`agent_before_settle` records the run outcome. At `agent_settled`, Pi has finished retries and queued work. The runtime checks for aborts separately because an aborted run can skip `agent_before_settle`. Only a completed run can schedule work.

The runtime checks blockers before queuing, at the start of an automatic turn and when it ends. An explicit `/goal start` still works. Clearing blockers restores eligibility subject to the other checks.

The runtime compares the progress fields at the start and end of each automatic turn. Saving the same values again stops continuation with `no-progress`. A change counts even if both updates have the same timestamp. Pi records scheduling decisions in `goal-continuation` custom entries.

## UI behavior

Pi stores the full drafting, start and continuation prompts as user messages. `registerMarkdownTransformer` changes only their appearance in the terminal. It restores the request's original Markdown and replaces the two handoff prompts with short status labels. The model, raw session entries and JSON output keep the full prompts.

While Pi streams tool arguments, the review shows `Drafting goal…`. Once the arguments are complete, the proposal lists the objective, numbered criteria and any source paths. After review, the original proposal collapses. Expand tool output to inspect it or use `/goal status` to see the saved version.

The UI uses public Pi primitives and degrades cleanly:

- draft review uses `ctx.ui.select`, `ctx.ui.editor`, and `ctx.ui.confirm`,
- TUI mode uses themed widget components and semantic theme tokens,
- RPC, JSON, print, and older hosts get readable plain text/status output,
- the active-goal widget stays compact and shows objective, criteria count, blockers, and current work,
- `/goal status` lists blockers and relevant next actions for active goals and hides stale work on completed goals,
- non-interactive errors name the next command or flag.

No legacy footer status is rendered.

## Runtime and harness alignment

- Continuation interruption uses `InputEvent.source`; only extension-generated follow-ups preserve the continuation state.
- Explicit handoffs use `sendUserMessage(..., { deliverAs: "followUp", expandPromptTemplates: false })`.
- Goal tools execute sequentially because they append to one branch-aware state stream.
- Behavior is keyed from `ctx.mode` so TUI and non-TUI hosts get the right output form.

## Intentional non-adoptions

| Feature                       | Why not now                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Project-trust-specific config | Session branch state and confirmations already guard risky mutations.                                        |
| Runtime model calls           | Goal work uses Pi's main agent turn; it does not register a custom provider or bypass Pi's model selection.  |
| Rich autocomplete             | Basic `/goal` subcommand completions exist. Richer completions can wait for real command-discovery friction. |

## Codex comparison

| Area         | Pi Agent Goal behavior                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------ |
| Persistence  | Pi custom session entries named `goal-state`, reconstructed from the current branch.                               |
| Commands     | Main goal lifecycle plus explicit `/goal start`, non-interactive `--start`, confirmations, and clean flag parsing. |
| Model tools  | Narrow tools only. No general objective rewrite tool.                                                              |
| Compaction   | Pi summarizes conversation history. The extension restores goal state from custom entries.                         |
| Continuation | Opt-in, capped by max turns, and guarded by idle, pending-message, stale-goal, and progress checks.                |
| UI           | Compact active-goal widget, `/goal status`, and tool renderers.                                                    |

Intentional gaps: no Codex app-server RPC compatibility, no SQLite table, no exact token/time accounting, and no exact Codex menu UI.

## Verification

Canonical release commands live in [`acceptance-criteria.md`](acceptance-criteria.md#validation-commands).

Each release also requires [terminal checks](acceptance-criteria.md#manual-session-lifecycle-smoke-checklist) for compaction, session navigation and the visible widget.

## Troubleshooting

| Symptom                                | Fix                                                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Import path rejected                   | Run Pi from the workspace root or import a file inside it. Symlinks cannot point outside the workspace.                                         |
| Directory import reports too many docs | Narrow the path or raise `maxFiles`. Import fails rather than dropping docs.                                                                    |
| Import requires `--yes`                | Review the source, rerun with `--yes`, and add `--start` only for immediate handoff.                                                            |
| Goal replacement rejected              | Confirm interactively or use `--replace` to authorize the replacement draft. Persistence still needs review unless using an approved tool path. |
| `/goal edit` fails                     | It needs interactive UI. Use `/goal <objective> --replace` without UI.                                                                          |
| Draft queued but no review appears     | The agent must call `propose_goal_draft`; a prose answer saves nothing.                                                                         |
| `review_ui_unavailable`                | Use the Pi TUI review path or an explicitly approved `create_goal` request.                                                                     |
| `/goal start` does not queue           | Confirm the goal exists, is active, and follow-up messaging is available.                                                                       |
| Continuation does not queue            | Enable `--goal-continuation`, check for saved blockers, keep the goal active and wait for idle with no pending messages.                        |
| Goal appears branch-stale              | Run `/goal status`; branch `goal-state` entries are the source of truth.                                                                        |

## Future work

- Optional richer Pi TUI popup if users need more than the compact widget plus `/goal status`.
- Optional stricter Codex parity, such as token/time accounting or RPC compatibility, if Pi users need it.
