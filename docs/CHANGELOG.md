# Changelog

## [2026.12.23]

- Rewrite the root README as a short quick-start and guide index.
- Split documentation into task-based guides for setup, workflows, goal reference, troubleshooting, and maintaining.

## [2026.12.22]

- Use Pi 1.11.0 and Node.js 22.19.0 or later. Pi supplies the coding agent, TUI and TypeBox.
- Goal drafts ask for observable results and keep explicit limits in the objective. Plain requests preserve spacing and quoted examples.
- Pi's terminal shows your request with its original punctuation and code blocks. The proposal appears once the agent has finished drafting it. Press Ctrl+O after review to see the original proposal.
- During drafting the agent can only propose a goal for review. Edit the objective, source paths and criteria before choosing Start. Invalid edits stay open for correction.
- Import confirmations preview criteria and constraints, show which objective a merge keeps and flag an immediate start.
- The agent must supply evidence to complete a goal. Pi can then show the final answer, including in print mode. Manual `/goal complete` still works.
- Saved blockers stop automatic work and model completion until the agent clears them. `/goal status` shows what needs attention.
- Cancelled reviews, pending user input, goal changes, aborted runs and final errors stop automatic work. A pause requested during a run takes effect before another run starts.
- Repeating the same progress update stops automatic continuation. Completed items remain visible to the model after compaction, even without a progress summary.
- Print and JSON commands wait for approved starts to finish. Previously, Pi could exit after saving the goal and before sending the request.
- Pi summarizes the conversation during compaction. The next run reads the active goal and its constraints from the selected branch. Existing sessions need no migration.
- Codemode scripts can read structured goal data and update progress. The model calls the creation, review and completion tools directly.
- `/goal import` preserves spaces and leading `@` or `-` characters. Quote the path if a filename contains a flag such as `--start`.
