# CLI reference (`avcode`)

The `avcode` command runs and manages T3 Code servers, background services, remote access, threads, workflows, and diagnostics. Run `avcode --help` or `avcode <command> --help` for full flags.

See [Install Agentville Code](./install.md#command-line) for how to get the command.

## Running and connecting

| Command                          | Description                                                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `avcode [path]` / `avcode start` | Start a foreground server and open the web app (optionally in a project directory).                                              |
| `avcode serve`                   | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                     |
| `avcode app [path]`              | Open a directory as a project/thread in the running desktop app.                                                                 |
| `avcode up`                      | Interactive setup for remote access (T3 Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `avcode connect`                 | Manage T3 Connect (`avcode connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).                 |
| `avcode status`                  | Show how other devices can reach this host (`--json`).                                                                           |
| `avcode pair`                    | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                    |

## Background service and updates

> The background service runs a published release, and Agentville Code has none yet. Until then `avcode up`, `avcode service install` and `avcode update` only say so and change nothing. Use `avcode serve --lan` for your other devices.

| Command                   | Description                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `avcode service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `avcode update [version]` | Update `avcode` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                |
| `avcode install`          | Install this version as the `avcode` command. To install the background service, run `avcode service install`.                                      |
| `avcode uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.agentville-code/userdata` and `service.env`).                           |

## Threads, projects, and workflows

| Command           | Description                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `avcode thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-avcode-thread). |
| `avcode project`  | Manage projects on the host (e.g. `avcode project add <path> --track <folder>`).                                                                                                                                               |
| `avcode workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                         |

## Environments, auth, themes, and policy

| Command              | Description                                                                                                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `avcode environment` | Name this environment on every device (`avcode environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `avcode auth`        | Manage pairing codes, sessions, and T3 Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                    |
| `avcode theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                       |
| `avcode policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                                 |

## Diagnostics and maintenance

| Command                | Description                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `avcode doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `avcode browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `avcode browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `avcode trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
