# Setup

For a first run, [try your first goal](../README.md#try-your-first-goal). This guide covers install options, `settings.json` setup, and loading a local checkout. See [maintaining](./maintaining.md#compatibility-baseline) for tested versions and peer dependency details.

## Requirements

- macOS or Linux
- Node.js `>=22.19.0`
- Pi `1.11.0`

Run `pi --version` to check your host.

## Install

Install globally, then restart Pi:

```bash
pi install npm:pi-agent-goal
```

| Task                                  | Command                           |
| ------------------------------------- | --------------------------------- |
| Global install                        | `pi install npm:pi-agent-goal`    |
| Project-local install                 | `pi install -l npm:pi-agent-goal` |
| One-off run without changing settings | `pi -e npm:pi-agent-goal`         |
| Check installation                    | `pi list`                         |
| Update                                | `pi update npm:pi-agent-goal`     |
| Remove                                | `pi uninstall npm:pi-agent-goal`  |

Add `-l` to `pi uninstall` to remove a project-local install.

Start Pi and run `/goal`. With no saved goal, Pi prints the command usage.

## Configure with `settings.json`

Instead of `pi install`, you can list the package directly in Pi's settings.

Global settings (`~/.pi/agent/settings.json`):

```json
{
	"packages": ["npm:pi-agent-goal"]
}
```

Project settings (`.pi/settings.json`):

```json
{
	"packages": ["npm:pi-agent-goal"]
}
```

Use project settings when a repository should always load the extension.

## Run a local checkout

```bash
git clone git@github.com:KristjanPikhof/Pi-Agent-Goal.git
cd Pi-Agent-Goal
npm ci
pi --no-extensions -e ./extensions/index.ts
```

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

For tests, packaging, and release checks on a local checkout, see [maintaining](./maintaining.md).
