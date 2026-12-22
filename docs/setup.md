# Setup

Use this guide to install `pi-agent-goal` or load a local checkout while developing the extension.

## Requirements

- macOS or Linux.
- Node.js `>=22.19.0`.
- `pi-agent-goal` version `2026.12.22`.
- Upstream Pi `1.11.0` (coding agent and TUI).

Run `pi --version` to check your host. Pi supplies the coding agent, TUI and TypeBox. The wildcard peer ranges let Pi share its own packages. We test on Pi `1.11.0`.

## Install from npm

Global install:

```bash
pi install npm:pi-agent-goal
```

Project-local install:

```bash
pi install -l npm:pi-agent-goal
```

One-off run without writing settings:

```bash
pi -e npm:pi-agent-goal
```

Then start Pi and check the command:

```text
/goal
```

With no saved goal, you should see command help.

## Start a goal

Interactive flow:

```text
/goal Fix CSV export so fields containing commas survive a round trip. Keep the existing API.
```

Check that the draft covers both the CSV round trip and the API constraint. Edit lets you correct the objective, source paths and acceptance criteria. Start saves the draft and queues one agent run. Cancel saves nothing.

To start an already active goal:

```text
/goal start
```

This queues one explicit handoff. It is not automatic idle continuation.

## Non-interactive starts

Use import or resume when a non-interactive run should save state and start immediately:

```bash
pi -e npm:pi-agent-goal -p "/goal import docs/prd.md --yes --start"
pi -c -e npm:pi-agent-goal -p "/goal resume --start"
```

`-c` continues the latest session for the current directory. The resume example assumes that session has a paused goal.

Plain `/goal <objective> --start` in non-interactive mode only queues the draft/review path. It does not persist or start work by itself.

## Settings.json form

Global settings live at `~/.pi/agent/settings.json`:

```json
{
	"packages": ["npm:pi-agent-goal"]
}
```

Project settings live at `.pi/settings.json`:

```json
{
	"packages": ["npm:pi-agent-goal"]
}
```

Use project settings when a repo should always load the extension.

## Local checkout development

```bash
git clone git@github.com:KristjanPikhof/Pi-Agent-Goal.git
cd Pi-Agent-Goal
npm ci
pi --no-extensions -e ./extensions/index.ts
```

Pi 1.11.0 pins `semver` 7.8.5. This checkout overrides it to 7.8.6 for development to address an npm advisory. The override applies only when installing this repository as the root project. Installing the extension leaves your Pi installation unchanged.

To link the checkout globally:

```bash
mkdir -p ~/.pi/agent/extensions
ln -s "$PWD/extensions/index.ts" ~/.pi/agent/extensions/pi-agent-goal.ts
```

To link it into another project:

```bash
mkdir -p /path/to/project/.pi/extensions
ln -s "$PWD/extensions/index.ts" /path/to/project/.pi/extensions/pi-agent-goal.ts
```

## Package entry point

Published and local installs load the source extension entry:

```json
{
	"pi": {
		"changelogPath": "./docs/CHANGELOG.md",
		"extensions": ["./extensions/index.ts"]
	}
}
```

Layout:

```text
extensions/index.ts
extensions/pi-goal/index.ts
```

`extensions/index.ts` re-exports the plugin from `extensions/pi-goal/index.ts`, which imports the implementation from `src/index.ts`.

## Package policy

Keep `README.md`, `docs`, `extensions`, `src`, and `LICENSE` in the npm package. Keep docs links relative so they work after `npm pack` and on GitHub.

Check package contents with:

```bash
npm pack --dry-run
npm run smoke:package
```

The package check installs the tarball with Pi and Pi TUI `1.11.0`, checks the packaged changelog, and runs `/goal`. Set `PI_GOAL_PACKAGE_SMOKE_PI_VERSION` or `PI_GOAL_PACKAGE_SMOKE_PI_TUI_VERSION` to test a different version of either package.

## Local verification

The canonical release list lives in [`acceptance-criteria.md`](acceptance-criteria.md#validation-commands), so keep this section as a quick local checklist rather than a second source of truth.

```bash
npm run typecheck
npm run lint
npm run format
npm test
npm run test:coverage
npm run smoke:pi
npm run smoke:package
npm pack --dry-run
```
