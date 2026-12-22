# Changelog

## [2026.12.22]

- Use Pi 1.11.0 and Node.js 22.19.0 or later. Pi supplies the coding agent, TUI and TypeBox.
- Draft review shows edited criteria before you choose Start. Only the first proposal can open review, and other goal tools cannot change the goal during drafting. The new run uses the approved objective.
- Cancelled reviews, pending user input, goal changes, aborted runs and final errors stop automatic work. A pause requested during a run takes effect before another run starts.
- Repeating the same progress update stops automatic continuation. Completed items remain visible to the model after compaction, even without a progress summary.
- Print and JSON commands wait for approved starts to finish. Previously, Pi could exit after saving the goal and before sending the request.
- Pi summarizes the conversation during compaction. The next run reads the active goal and its constraints from the selected branch. Existing sessions need no migration.
- Codemode scripts can read structured goal data and update progress. The model calls the creation, review and completion tools directly.
- `/goal import` preserves spaces and leading `@` or `-` characters. Quote the path if a filename contains a flag such as `--start`.
