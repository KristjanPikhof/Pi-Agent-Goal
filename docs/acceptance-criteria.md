# `/goal` acceptance criteria

This checklist records release status for the Pi `/goal` extension.

Status key:

- **Automated**: covered by unit or integration-style tests.
- **Manual smoke**: verify in the Pi terminal for each release. See [recorded results](#terminal-results-for-20261222).
- **Future work**: intentionally not implemented in this rollout.

## Release baseline and packaging

| Criterion                                                                 | Status                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Version `2026.12.22` has a matching entry at `pi.changelogPath`.          | Installed package check                                       |
| Runtime requires Node.js `>=22.19.0`.                                     | Automated by package metadata and docs review                 |
| Coding agent, TUI and TypeBox use wildcard peers.                         | Package metadata tests                                        |
| Development dependencies target Pi packages `^1.11.0`.                    | Package metadata tests                                        |
| The installed tarball loads with Pi and Pi TUI `1.11.0`.                  | `npm run smoke:package`                                       |
| Package includes `extensions`, `src`, `README.md`, `docs`, and `LICENSE`. | Automated by `npm pack --dry-run` and `npm run smoke:package` |
| Internal docs links are relative.                                         | Docs review                                                   |

## Command behavior

| Criterion                                                                                                               | Status                                         |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `/goal` shows usage when no goal exists.                                                                                | Automated                                      |
| `/goal` shows objective, status, source docs, progress, and next actions when a goal exists.                            | Automated                                      |
| `/goal <objective>` asks the chat agent to call `propose_goal_draft` with objective and acceptance criteria.            | Automated                                      |
| `propose_goal_draft` validates objective and at least one acceptance criterion before review.                           | Automated                                      |
| Interactive review uses public Pi `select`, `editor`, and `confirm` APIs.                                               | Automated by harness, live TUI is manual smoke |
| Start saves and starts, Edit opens a prefilled markdown draft, and Cancel saves nothing.                                | Automated by harness, live TUI is manual smoke |
| Plain requests keep internal whitespace and quoted examples. Separate, unquoted flags are removed.                      | Automated                                      |
| Review edits can add, remove or replace source paths. An invalid edit keeps the text available for correction.          | Automated, live TUI is manual smoke            |
| Replacing an existing goal requires confirmation or `--replace` where appropriate.                                      | Automated                                      |
| `/goal start` queues one explicit handoff for the current active goal.                                                  | Automated                                      |
| Start in draft review saves the goal and schedules a fresh run with the accepted objective.                             | SDK test                                       |
| Non-interactive immediate start requires an approved path such as import with `--yes --start` or resume with `--start`. | Automated                                      |
| Plain non-interactive `/goal <objective> --start` only queues drafting/review and does not save or start by itself.     | Automated                                      |
| `/goal edit` requires an existing goal and persists confirmed edits.                                                    | Automated with harness editor                  |
| `/goal clear` removes the goal and hides active-goal UI.                                                                | Automated                                      |
| `/goal pause` stops goal system context, continuation eligibility, completion, and progress updates.                    | Automated                                      |
| `/goal resume` reactivates a paused goal without rewriting objective or criteria.                                       | Automated                                      |
| `/goal complete` marks only active goals complete.                                                                      | Automated                                      |
| Complete goals stay terminal until cleared or replaced.                                                                 | Automated                                      |
| Mutating commands wait for idle and re-read before save.                                                                | Automated by command harness and source review |

## PRD and docs input

| Criterion                                                                                                                                   | Status    |
| ------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `/goal import <file>` reads PRD, markdown, and text files.                                                                                  | Automated |
| Quoted flags stay literal. Paths retain leading dashes, `@`, repeated spaces and Unicode spaces.                                            | Automated |
| File import extracts objective, constraints, acceptance criteria, source paths, risks, and open questions where headings are present.       | Automated |
| `/goal import <directory>` scans supported docs and skips generated/vendor directories.                                                     | Automated |
| Directory import fails clearly when supported docs exceed `maxFiles`; it does not silently truncate.                                        | Automated |
| Imported state stores source paths and compact briefs, not repeated full document text.                                                     | Automated |
| Import creates a goal when none exists.                                                                                                     | Automated |
| Import merges and dedupes source docs, constraints, and criteria into an existing active goal without rewriting the objective.              | Automated |
| Import previews the retained or new objective, up to three criteria and constraints each, remaining counts and any immediate start.         | Automated |
| Non-interactive import requires `--yes`.                                                                                                    | Automated |
| Import rejects paused or complete goals without mutation and tells the user to resume, clear, or replace first.                             | Automated |
| Missing, unreadable, binary, oversized, unsupported, out-of-workspace, and symlink-escaped paths return clear errors after realpath checks. | Automated |

## Model tools

| Criterion                                                                                                                                         | Status                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `get_goal` returns current goal state and source paths.                                                                                           | Automated                     |
| In Codemode-only sessions the model can call review, creation and completion directly. Scripts can update progress and read structured goal data. | SDK test                      |
| `create_goal` works only with explicit approval and fails if a goal already exists.                                                               | Automated                     |
| `propose_goal_draft` is the review-only path for agent-drafted `/goal` proposals.                                                                 | Automated                     |
| `propose_goal_draft` saves only after Start.                                                                                                      | Automated                     |
| `propose_goal_draft` returns `review_ui_unavailable` and saves nothing when review UI is missing.                                                 | Automated                     |
| Drafting blocks all tools except the first proposal, including file writes before and after Start or Cancel in one batch.                         | SDK test                      |
| `complete_goal` requires an active goal, nonblank evidence and no saved blockers. The assistant can then report the result.                       | Automated, SDK and CLI tests  |
| Progress updates replace supplied lists and preserve omitted fields. The tool display shows blockers even with a summary.                         | Automated                     |
| `complete_goal` and `update_goal_progress` reject paused goals.                                                                                   | Automated                     |
| The model cannot silently rewrite objective, source docs, constraints, or acceptance criteria.                                                    | Automated by schema and tests |
| Tool results include enough details for state reconstruction and UI rendering.                                                                    | Automated                     |
| Tool renderers are concise and readable.                                                                                                          | Automated                     |
| Expected denials return soft refusals with `details.status: "refused"`; invalid input and unexpected failures remain hard errors.                 | Automated                     |

## Runtime, theme, and UI

| Criterion                                                                                          | Status                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Runtime uses `InputEvent.source` to distinguish extension handoffs from user and RPC input.        | Automated                                         |
| Explicit handoffs use follow-up delivery for `/goal start`, `--start`, and continuation turns.     | Automated                                         |
| Tool renderers use semantic theme tokens and remain readable without a theme.                      | Automated                                         |
| Active-goal widget uses themed TUI components when `ctx.mode` is `tui`.                            | Automated, live TUI is manual smoke               |
| RPC, JSON, print, and no-widget hosts receive readable plain-text/status fallback.                 | Automated                                         |
| No legacy footer status is rendered; goal state appears in the compact widget and `/goal status`.  | Automated, live TUI is manual smoke               |
| Widget shows short active-goal progress and disappears when not useful.                            | Automated, live TUI is manual smoke               |
| `/goal status` works interactively and degrades when `ctx.hasUI` is false.                         | Automated                                         |
| Errors are actionable and name the next command or flag where relevant.                            | Automated                                         |
| Goal context uses Pi's structured system-prompt sections instead of repeated custom messages.      | Automated by source and docs review               |
| Basic `/goal` subcommand argument completions are implemented; richer autocomplete is future work. | Automated by command registration and docs review |

## System context, state, and compaction

| Criterion                                                                                                   | Status                                                       |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Work on an active goal gets one `goal` section. A replacement draft omits the previous goal's instructions. | SDK test                                                     |
| Paused, complete, or cleared goals do not populate active-goal system context.                              | Automated                                                    |
| System context includes objective, criteria, escaped constraints, source briefs, progress and safety rules. | Automated                                                    |
| All legacy hidden goal messages are filtered, including snapshots with the current ID.                      | SDK test                                                     |
| Canonical state is persisted as Pi custom entries inside the session.                                       | Automated                                                    |
| State reconstructs from `ctx.sessionManager.getBranch()`.                                                   | Automated                                                    |
| Branch navigation shows selected-branch state, not global latest state.                                     | Automated with branch fixtures, live `/tree` is manual smoke |
| Replacing a goal produces a new `goalId`.                                                                   | Automated                                                    |
| Stale updates for previous `goalId`s are ignored.                                                           | Automated                                                    |
| Repeated native compaction retains conversation summaries, instructions and branch state.                   | SDK test, live `/compact` is manual smoke                    |
| Auto-compaction preserves the same state.                                                                   | Manual smoke                                                 |
| After compaction, `/goal status` still works from canonical entries.                                        | Automated by reconstruction, live command is manual smoke    |
| After compaction, the next model turn receives correct short goal context.                                  | Automated by hook/context tests, live turn is manual smoke   |

## Continuation and Codex parity

| Criterion                                                                                                                                                                | Status        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| Explicit start handoff remains separate from automatic idle continuation.                                                                                                | Source review |
| `/goal start` and `--start` do not enable background work.                                                                                                               | Source review |
| Continuation finalizes and schedules on `agent_settled`, not `agent_end`, after retries and queued continuations settle.                                                 | Automated     |
| Aborts, terminal errors, declined replacement and cancelled reviews prevent automatic work.                                                                              | SDK test      |
| Saved blockers stop automatic work. Clearing them with `blocked: []` allows continuation when other checks pass.                                                         | SDK test      |
| Runtime continuation only runs when the goal is active, Pi is idle, and no pending user messages exist.                                                                  | Automated     |
| Continuation re-checks `goalId` before queuing and before starting work.                                                                                                 | Automated     |
| Continuation stops on no progress, completion, pause, clear, user interrupt, replacement, duplicate queue, pending messages, busy state, disabled flag, or max-turn cap. | Automated     |
| Exact Codex token/time budget accounting.                                                                                                                                | Future work   |
| Codex SQLite `thread_goals` table and app-server RPC compatibility.                                                                                                      | Future work   |
| Exact Codex goal menu UI.                                                                                                                                                | Future work   |

## Validation commands

Run this checklist before release:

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

`npm run smoke:pi` uses Pi's offline provider and a temporary workspace. It checks that an approved import reaches `complete_goal` and prints the final answer. It also checks the sequence of start and continuation replies in JSON mode. `npm run smoke:package` installs the baseline versions from the development dependencies. See [setup](setup.md#package-policy) for overrides.

Each release requires a real terminal check for `/reload`, `/resume`, `/tree`, `/fork`, `/compact` and the visible widget. Record evidence separately from automated tests.

## Test coverage map

| Area                                                                                                       | Status                                                      |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| State reducer and branch reconstruction.                                                                   | Automated                                                   |
| Doc extraction from PRD and docs folder.                                                                   | Automated                                                   |
| Tool permission boundaries and `propose_goal_draft` Start/Edit/Cancel behavior.                            | Automated                                                   |
| `/goal` command lifecycle.                                                                                 | Automated                                                   |
| Reload, resume, tree, and fork reconstruction behavior.                                                    | Automated with simulated session events and branch fixtures |
| Native compaction, legacy context filtering, reviewed handoffs and Codemode.                               | Pi SDK with an offline provider                             |
| `agent_settled` finalization plus idle, no-progress, stale `goalId`, duplicate queue, and max-turn guards. | Automated                                                   |
| Live TUI tests for `/reload`, `/resume`, `/tree`, `/fork`, `/compact`, and the visible active-goal widget. | Manual release check                                        |

## Manual session lifecycle smoke checklist

Before release, run these checks in a real TUI session and record command sequence, expected state, observed result, Pi/package version, terminal mode, and screenshots or transcript snippets when available.

1. Start Pi with the extension:

   ```bash
   pi --no-extensions -e ./extensions/index.ts
   ```

2. Run `/goal` and confirm usage renders without starting an agent turn.
3. Run `/goal Ship a multi-turn verification goal`. Confirm the command asks the chat agent to draft with `propose_goal_draft` and wait for review UI.
4. Choose Cancel and confirm no goal is saved.
5. Run the goal command again and choose Edit. Remove all criteria and submit. Check that the editor keeps the text and explains the error. Add a criterion and a source path, review both, then choose Start. Confirm one new run gets the approved fields.
6. Run `/goal start` and confirm one follow-up agent turn is queued for the active goal.
7. Run `/goal status`, `/goal pause`, `/goal resume --start`, `/goal complete --yes`, and `/goal clear --yes`. Confirm status output and active-goal widget update or disappear at each step. Confirm resume `--start` queues only the explicit handoff.
8. Create `docs/prd.md`, run `/goal import docs/prd.md --start`, and check the objective, criteria, constraints and start intent before approval. Confirm `/goal status` shows the source and criteria.
9. Import a second doc into the same goal and confirm source docs, constraints, and criteria merge without replacing the objective.
10. Repeat a non-interactive import with `--yes --start` and confirm it starts immediately.
11. Trigger `/compact`; confirm `/goal status` still shows objective, criteria, source brief, and progress. Then send a normal prompt and verify the active goal system section is rebuilt for the selected branch.
12. Run `/reload`, then reopen the session with `/resume`. Confirm the active-goal widget and `/goal status` reconstruct from current branch custom entries.
13. Use `/fork` and `/tree` to navigate between branches with different goal mutations. Confirm each branch shows its own goal state and stale context from the other branch is absent.
14. Start Pi with continuation enabled:

    ```bash
    pi --no-extensions -e ./extensions/index.ts --goal-continuation --goal-continuation-max-turns 3
    ```

15. Save a blocker with `update_goal_progress`. Confirm automatic work stops and `complete_goal` refuses completion. Resolve it and send `blocked: []`. Check that continuation stops after no progress or the turn limit. Complete with evidence and confirm the final answer appears.
16. Confirm automatic continuation is distinct from `/goal start` and `--start`; it should queue only while Pi is idle and the continuation flag is enabled.
17. Run quick non-interactive load checks:

    ```bash
    pi --no-session --no-extensions -e ./extensions/index.ts -p /goal
    pi --no-session --no-extensions -e ./extensions/index.ts --goal-continuation -p /goal
    ```

18. Run package and targeted coverage checks:

    ```bash
    npm run smoke:package
    npm run test:coverage
    ```

## Terminal results for 2026.12.22

Checked on 2026-12-22 with upstream Pi 1.11.0, Node.js 26.13.1 and the local extension on macOS. Pi ran in a 126 × 46 tmux terminal with isolated settings and session files. A temporary extension registered Pi's `fauxProvider` to supply scripted replies and log each request's active goal section. These checks cover Pi's real UI and session handling. They do not measure a hosted model's drafting or summary quality.

| Check                                                                      | Observation                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/goal`, Cancel, Edit, Start                                               | Help appeared without a model call. Cancel saved nothing. After Edit, the review showed `Verify in terminal including edited content`. Start sent one request with that criterion. The widget showed `Goal · Active · AC: 1 · Check reviewed criteria`.                                               |
| `/goal start`, pause, resume, complete and clear                           | Explicit Start and `/goal resume --start` each produced one start. The widget disappeared on pause, returned on resume and disappeared on completion. Clear removed the goal.                                                                                                                         |
| `/goal import "plan  one.md"`, then `/goal import second.md --yes --start` | The confirmation preserved both spaces. Declining the first start left the goal active. The second import kept `Verify imported branch` and merged both criteria and constraints. The request contained `Preserve &lt;literal&gt; values`.                                                            |
| Progress, `/compact` and automatic compaction                              | The progress tool set `Checking branch state`. Pi reported `Compacted from 5,372 tokens` after `/compact` and `Compacted from 5,911 tokens` after a long reply in an 8k context window. Status retained both source briefs and progress. The next request after each compaction had one goal section. |
| `/reload`, `/tree`, `/fork` and `/resume`                                  | Reload restored the widget. Tree navigation returned to `Check reviewed criteria` with one criterion and no imported sources. Forking at the later prompt restored `Verify imported branch`, two criteria and the progress item. Resuming the parent restored its edited criterion.                   |
| `--goal-continuation --goal-continuation-max-turns 3`                      | After a progress update, the session recorded `queued`, `started`, then `stopped` with `no-progress` on turn 1. Cancelling a replacement left the imported goal intact.                                                                                                                               |
| Non-interactive commands                                                   | `-p` returned a start reply for the approved import and for `-c -p "/goal resume --start"` on the paused parent. JSON output for `/goal Draft only --start` showed `review_ui_unavailable` and no saved goal.                                                                                         |

Additional checks for draft review, blocking and completion in the same terminal setup:

- Pasting a multiline `/goal` with a fenced TypeScript example showed `Don't`, `A & B` and `a < b` correctly, including after `/reload`. The transcript omitted the drafting instructions. Start used the edited criterion. Ctrl+O expanded the original proposal.
- An invalid edit reopened with the text intact. Adding `plan  one.md` to the proposed `second.md` produced one start with exactly those two references. A separate request kept both spaces and treated `--start` inside a quoted filename as text.
- `/goal import "plan  one.md" --start` showed the criterion, constraint and immediate start. Importing `second.md` kept the first objective. After `/compact`, one goal section contained both documents, both criteria and the saved progress.
- The saved blocker `Need the API spec` prevented automatic work and `complete_goal`. Clearing it allowed one automatic turn, which stopped with `no-progress`. Completing with evidence then printed `Missing endpoint: /reset. No files changed.`

## Prompt comparison

On 2026-12-22, a local experiment compared the original prompts at `7fbdc63`, a minimal instruction and variants with separate drafting and work instructions. Apple's on-device Foundation Models generated structured drafts and suggested next actions with greedy sampling. Each case used a fresh session. The Pi checks above used scripted replies and tested what happens when the agent calls a tool.

On the same ten requests, the original prompt invented paths in five drafts. The selected prompt invented none but omitted named files in two. It also suggested an unrequested one-second target and an unrelated review criterion. This is why the user can edit every draft field before approval.

In three blocked scenarios, the shorter continuation prompt led the model to ask for help without mentioning a progress update. With `update_goal_progress` and `complete_goal` named in the final prompt, it suggested recording the blocker in all three. In a completed review it still suggested listing findings without explicitly choosing `complete_goal`. These examples do not predict how often a hosted model will use a tool correctly.

## Definition of done

The rollout is ready when automated checks pass, package contents are verified, docs links are reviewed, and live TUI lifecycle evidence is recorded.

Future work remains Codex-exact compatibility: app-server RPC, SQLite persistence, exact token/time budgets, and exact Codex goal menu UI.
