# pi-agent-goal

Add persistent, branch-aware `/goal` workflows to [Pi](https://github.com/earendil-works/pi). You can set a multi-turn objective, review the draft before anything is saved, import requirements from markdown docs, and keep goal progress intact across `/compact`, `/fork`, `/tree`, and `/resume`.

## Try your first goal

You need macOS or Linux, Node.js `>=22.19.0`, and Pi `1.11.0`. Install the package and start Pi:

```bash
pi install npm:pi-agent-goal
pi
```

Run `/goal` to check that the command loaded (it shows usage when no goal is set), then draft your first goal:

```text
/goal Review the checkout changes. Report regressions with file locations, or say if you found none. Do not edit files.
```

Pi asks the agent to draft an objective, source paths, and acceptance criteria. During drafting, the agent cannot edit files or run commands. Review the proposal and choose **Edit** to adjust it, **Start** to save and run one handoff, or **Cancel** to discard it.

Once saved, a compact widget tracks the active goal and `/goal status` shows full progress, criteria, and blockers. If no review opens, check [troubleshooting](./docs/troubleshooting.md).

<p align="center">
  <img height="900" alt="Pi plugin /goal by Kristjan Pikhof" src="https://github.com/user-attachments/assets/ff9512e7-f8a8-4c11-acb5-8406e5c443be" />
</p>

## Import docs and control when work runs

To pull requirements from a PRD or docs folder, run `/goal import docs/prd.md`. Imports are read-only and restricted to the current workspace. Importing into an existing active goal merges source docs, constraints, and criteria without rewriting the objective.

Saving or resuming a goal never starts background work on its own. Use `/goal start` to queue one explicit handoff. For non-interactive runs (`pi -p`) or opt-in automatic continuation (`--goal-continuation`), see [workflows](./docs/workflows.md).

## What to read next

| I want to…                                                          | Guide                                        |
| ------------------------------------------------------------------- | -------------------------------------------- |
| Install per project, use `settings.json`, or run a local checkout   | [Setup](./docs/setup.md)                     |
| Draft goals, import PRDs, use branches/compaction, or run headless  | [Workflows](./docs/workflows.md)             |
| Check a `/goal` command, flag, model tool, or continuation rule     | [Goal reference](./docs/goal-reference.md)   |
| Fix a blocked goal, rejected import, or missing review              | [Troubleshooting](./docs/troubleshooting.md) |
| Check Pi compatibility, Codex gaps, or run tests and release checks | [Maintaining](./docs/maintaining.md)         |

## License

MIT. See [LICENSE](./LICENSE).
