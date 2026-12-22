# Troubleshooting

## Quick checks

When `/goal` does not behave as expected, check four things first:

1. Run `/goal status` to verify the current branch's goal, status (`active`, `paused`, or `complete`), and any saved blockers.
2. If you just used `/fork`, `/tree`, `/reload`, or `/resume`, confirm you are on the branch where the goal was saved.
3. Check whether you are running in Pi's interactive TUI or in non-interactive mode (`pi -p` / JSON / RPC). Draft review and `/goal edit` require interactive UI.
4. Check launch flags: automatic continuation requires `--goal-continuation`, and non-interactive destructive or import actions require `--yes` or `--replace`.

If `/goal` itself is missing, run `pi list` and restart Pi after installing or updating. See [setup](./setup.md#install).

## Common problems

| Symptom                                  | Fix                                                                                                                                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Import path is outside the workspace     | Run Pi from the workspace root or move the file inside it. Realpaths are checked, including symlink targets.                                                                             |
| Import requires `--yes`                  | Non-interactive mode cannot show a confirmation prompt. Review the file, rerun with `--yes`, and add `--start` only if work should begin right away.                                     |
| Directory import has too many docs       | Narrow the path to a subfolder (default limit is `25` files per directory). Import fails rather than silently truncating.                                                                |
| Import rejects the current goal          | Import only creates a goal or merges into an **active** goal. Run `/goal resume`, `/goal clear`, or replace a paused/complete goal first.                                                |
| Replacement fails non-interactively      | Pass `--replace` (for example `/goal <objective> --replace`). Plain text still requires review unless you use an approved path.                                                          |
| `/goal edit` fails                       | The editor requires interactive UI. Use `/goal <objective> --replace` in non-interactive mode.                                                                                           |
| Draft queued but no review appears       | The agent must call `propose_goal_draft`; a prose reply saves nothing. Ask again or inspect the agent turn.                                                                              |
| `review_ui_unavailable`                  | Run the review flow in the Pi TUI, or use an explicitly approved `create_goal` or `/goal import ... --yes --start` path.                                                                 |
| `/goal start` does not queue work        | Run `/goal status` and verify a goal exists and is `active`. Paused and complete goals reject `/goal start`.                                                                             |
| Continuation does not start              | Launch Pi with `--goal-continuation`, check `/goal status` for saved blockers, make sure the goal is active, and wait for Pi to finish pending input.                                    |
| Continuation stopped early               | Check `/goal status` for blockers, verify the agent updated progress on the last turn (repeating identical progress stops with `no-progress`), or raise `--goal-continuation-max-turns`. |
| Goal looks stale after branch navigation | Run `/goal status`; state is reconstructed from the selected branch's `goal-state` entries.                                                                                              |
