# Workflows

Common ways to use `/goal` day to day. Start with [setup](./setup.md) if you have not installed the extension yet, or see the [goal reference](./goal-reference.md) for every command, flag, and limit.

## Draft and review a goal

Type `/goal` followed by what you want to accomplish:

```text
/goal Fix CSV export so fields containing commas survive a round trip. Keep the existing API.
```

Pi asks the agent to propose a structured draft. During that drafting turn, the extension blocks all other tools so the agent cannot edit files or run commands before you approve.

Check three fields before choosing **Start**:

- **Objective:** Does it capture the deliverable and any hard limits (such as "Keep the existing API" or "Do not edit files")?
- **Source paths:** Add missing files or remove guesses, one path per line. These are saved as references; use `/goal import` when you want Pi to read documents and extract requirements.
- **Acceptance criteria:** Are they observable checks you actually want? Remove any invented targets.

Choose **Edit** to fix the draft, **Start** to save and run one handoff, or **Cancel** to discard it. If an edit leaves the objective blank or removes all criteria, the editor stays open with your text so you can fix it. Press `Ctrl+O` after review if you want to expand the original proposal.

To queue another explicit turn later on the saved goal, run:

```text
/goal start
```

## Import a PRD or docs folder

Import requirements directly from a markdown or text file, or from a folder of docs:

```text
/goal import docs/prd.md
/goal import docs/specs --start
```

Before saving, Pi shows a confirmation with the objective, source files, up to three incoming criteria and three constraints (plus counts of any remaining items), risks, open questions, and whether `--start` will begin work right away.

- **No goal yet:** creates a new active goal from the imported docs.
- **Active goal exists:** merges source docs, constraints, and criteria without rewriting your objective.
- **Paused or complete goal:** import refuses without changing state; resume, clear, or replace the goal first.

If a path contains spaces or flag-like text, quote the path:

```text
/goal import "docs/Phase  1 --start notes.md" --yes
```

Only unquoted flags count.

## Check progress, handle blockers, and finish

Check the full goal state at any time:

```text
/goal status
```

This shows the objective, status, acceptance criteria, constraints, completed items, source docs, blockers, and suggested next commands.

Common lifecycle commands:

```text
/goal edit       # Edit objective and criteria in the interactive editor
/goal pause      # Pause goal context, progress updates, completion, and continuation
/goal resume     # Reactivate a paused goal (add --start to run immediately)
/goal complete   # Mark an active goal complete (add --yes to skip confirmation)
/goal clear      # Remove the goal and hide the widget (add --yes to skip confirmation)
```

If the agent records a blocker, `/goal status` shows what it needs. Automatic continuation and model completion pause until you answer in chat and the agent clears the blocker. You can still run `/goal start` or `/goal complete` yourself.

## Work across branches and compaction

Goal state is stored in Pi session entries and reconstructed from the current branch. That means:

- `/fork` and `/tree` show the goal as it existed on the selected branch, not a global latest value.
- `/compact` and auto-compaction summarize conversation history while keeping your saved goal, source briefs, and progress intact for the next turn.
- `/reload` and `/resume` restore the active-goal widget and `/goal status` from the selected branch.

If a goal looks unexpected after switching branches, run `/goal status` to inspect that branch's saved state.

## Run non-interactively

In print or JSON mode (`pi -p`), plain `/goal <objective> --start` does **not** save or start work by itself—it only queues the draft/review flow, which requires interactive review.

Use an approved start path when a non-interactive run should begin right away:

```bash
# Import a doc and start immediately
pi -e npm:pi-agent-goal -p "/goal import docs/prd.md --yes --start"

# Reopen the latest session in this directory and resume a paused goal
pi -c -e npm:pi-agent-goal -p "/goal resume --start"
```

To replace an existing goal without an interactive confirmation prompt, pass `--replace` (plain text still requires review unless you use an approved path).

## Opt in to automatic continuation

`/goal start` and `--start` queue a single handoff. They never start background or multi-turn loops on their own.

To let Pi keep working automatically after a turn finishes, launch Pi with `--goal-continuation`:

```bash
pi -e npm:pi-agent-goal --goal-continuation
pi -e npm:pi-agent-goal --goal-continuation --goal-continuation-max-turns 3
```

Automatic continuation stops as soon as:

- the goal is completed, paused, cleared, or replaced,
- a blocker is saved,
- a turn makes no progress update (or repeats the same progress),
- you send a message, abort the run, or hit an error,
- the turn limit is reached (default: `3`).

See [continuation rules](./goal-reference.md#continuation) for the full guard list.
