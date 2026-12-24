# Agentville Code Development Loop

This guide covers the local toolchain, worktree workflow, dev servers, and isolation guarantees for developing Agentville Code alongside an existing T3 Code install and a legacy Agentville engine.

## Toolchain

Agentville Code uses Vite+ (`vp`), which provides the pinned Node (`26.15.1`) and pnpm (`12.26.0`) declared in `package.json` without altering the system Node installation (v24).

Put Vite+ on `PATH` for your shell session:

```sh
export PATH="$HOME/.local/share/vite-plus/bin:$PATH"
```

Verify the environment before starting:

```sh
node scripts/agentville/doctor.ts
```

The doctor checks:

- `vp` availability and version.
- Node inside the repository (via `vp`) versus system Node outside the repository (system Node should stay untouched).
- Free disk space on the repository volume.
- Whether `127.0.0.1:5275` is already serving the legacy Agentville engine (expected during coexistence).
- That no default Agentville Code state path resolves under `~/.t3` and no outbound default points to `*.t3.codes`.

## Worktrees and Dependencies

Develop in sibling worktrees branched from `agentville`:

```sh
git worktree add -b av/<topic> ../agentville-code-wt/<topic> agentville
cd ../agentville-code-wt/<topic>
vp i
```

The pnpm store is shared across worktrees, so repeat installs are fast. Only fetch Electron when doing desktop work:

```sh
vp run --filter @t3tools/desktop ensure:electron
```

## Running Dev Servers

### Web dev (server + web UI)

In the main checkout, dev state defaults to `~/.agentville-code/dev`. Inside a linked git worktree, the dev runner defaults to `<worktree>/.agentville-code/userdata` so parallel worktrees never collide; pass `--home-dir ~/.agentville-code/dev` when you want to share the dev state directory.

```sh
# Main checkout (uses ~/.agentville-code/dev)
vp run dev --no-seed

# Explicit dev home (works from any worktree)
vp run dev --no-seed --home-dir ~/.agentville-code/dev
```

Dev servers never seed from `~/.t3/userdata`. Read the actual server and web ports from the `[dev-runner]` log line and open the printed pairing URL.

### Desktop dev (Electron + web UI)

Ensure the Electron binary is installed, then launch desktop dev:

```sh
vp run --filter @t3tools/desktop ensure:electron
vp run dev:desktop --no-seed --home-dir ~/.agentville-code/dev
```

Desktop dev uses isolated Electron `userData` (`agentville-code-dev`), bundle ID `dev.agentville.code.dev`, and URL scheme `agentville-code-dev://`, so it runs side by side with a real T3 Code desktop install without sharing locks, profiles, or state.

Desktop dev shows Agentville only from a server on this machine: a server elsewhere names the packaged app's page, so the dev page cannot read its answer.

### Installed app

`install-desktop.ts --build` builds the app, signs it ad hoc, copies it to `~/Applications` and verifies the
copy's signature. `--app <path> --install-dir <dir>` installs a finished build somewhere else.

```sh
node scripts/agentville/install-desktop.ts --build
```

`desktop-check.ts` runs a built app off screen, with an isolated engine and temporary homes, and checks its
Team list, links, browser tabs, context menus and the decisions only a person may make. CI runs it on Linux
(the `desktop-app` job), where the command needs `xvfb-run -a` in front:

```sh
node scripts/agentville/desktop-check.ts "<dir>/Agentville Code.app/Contents/MacOS/Agentville Code"
```

### Windows

Install Vite+ and git, then run `vp i` in the checkout. There is no launchd, so the scripts in
`scripts/agentville` run the engine; the app still only attaches to it.

| Script       | What it does                                                                                |
| ------------ | ------------------------------------------------------------------------------------------- |
| `Start.cmd`  | Starts this checkout's engine if none answers on the port, then opens the app               |
| `Stop.cmd`   | Closes the app, then stops the engine if `Start.cmd` started it                             |
| `Update.cmd` | Does both, updates and rebuilds from this checkout, and starts again ("Update now" runs it) |

`node scripts/agentville/install-desktop.ts --build` copies the unpacked app to
`%LOCALAPPDATA%\Programs\Agentville Code` and adds a Start Menu entry. For an installer, run
`node scripts/build-desktop-artifact.ts --platform win --target nsis`. Builds are unsigned, so SmartScreen
warns on first launch. `AGENTVILLE_PORT` picks another port, and `AGENTVILLE_WINDOWS_ACTIONS=off` turns
account switching and starting, stopping and restoring agents off.

### SSH hosts

The desktop app connects over SSH only to a machine that has `avcode` of the app's own version. There are
no releases to download, so build it there, from a checkout of the commit the app was built from. That
machine needs git, Vite+ and Node 26.15.1:

```sh
vp i
vp run --filter t3 build
chmod +x apps/server/dist/bin.mjs
mkdir -p ~/.local/bin
ln -sf "$PWD/apps/server/dist/bin.mjs" ~/.local/bin/avcode
```

Both `avcode` and Node must be on the `PATH` of your own login shell on that machine (bash, zsh, ksh, fish or
nu; with another one, the app asks `sh`). Check from your own machine, the way the app does:

```sh
ssh <host> 'exec "$SHELL" -l -c "avcode --version"'
```

Don't set `AGENTVILLE_CODE_HOME` in a profile on that machine. The app starts its server there without it, but an agent's
own login shell would read it again, and `avcode` run from there would use the other folder.

Without a match, the app says what is missing and leaves nothing on the host.

The environment it opens there is new and empty. Threads that T3 Code has on the host stay in T3 Code. If the
connection was saved before, remove it and add it again.

The server that the app starts there gets none of the login shell's `T3CODE_*` variables. They are often T3
Code's, and one of them would publish our server on the tailnet.

### Providers during development

Use the built-in `Replay (dev)` provider for zero-cost local iteration. Until the engine bridge (`E1`) is running on the live Agentville engine, run any dev Claude threads with a non-default `homePath` or use `Replay (dev)`.

## Hard Rules

- **Never touch `~/.t3/userdata`.** Never point a dev server at `~/.t3` or `~/.t3/userdata`, never open its SQLite database read-write, and never seed from it.
- **Never set `VITE_HTTP_URL` or `VITE_WS_URL` for web dev.** Web dev is single-origin: Vite proxies `/api`, `/ws`, `/oauth`, and `/.well-known` to the local server. Setting those variables bakes localhost into the client bundle and breaks remote browsers.
- **Never kill processes by pattern.** Do not run `pkill -f` or `pgrep | kill` against repo or node names. Capture the PID you launched and stop only that PID.

## Fork Isolation Defaults

| Setting                         | Agentville Code default                                      |
| ------------------------------- | ------------------------------------------------------------ |
| Home directory                  | `~/.agentville-code` (dev: `~/.agentville-code/dev`)         |
| Worktree state dir              | `<worktree>/.agentville-code`                                |
| Server port                     | `4773`, then the next free one (dev runner: `13773`)         |
| Desktop product name            | `Agentville Code`                                            |
| Desktop bundle / app ID         | `dev.agentville.code` (dev: `dev.agentville.code.dev`)       |
| URL scheme                      | `agentville-code://` (dev: `agentville-code-dev://`)         |
| CLI binary / shim               | `avcode`                                                     |
| Auto-update feed                | Off by default (points nowhere until the fork updater lands) |
| Product telemetry               | `off` by default, ingest host empty                          |
| Hosted app / T3 Connect / Clerk | Empty / off by default (no `*.t3.codes` defaults)            |

Internal workspace package names (`@t3tools/*`) and environment variable names (`T3CODE_*`) are kept intact to minimize upstream merge friction.

The one exception is the data folder. `AGENTVILLE_CODE_HOME` chooses it, and the app never reads `T3CODE_HOME`: someone who set
that for T3 Code would otherwise have both apps in one folder. Nor do its own processes pass `T3CODE_HOME` to each other, because
an inherited value would look the same as one the app had set. After an upstream merge, `scripts/agentville/ownHome.test.ts` names
every new line that uses it. Change those to `AGENTVILLE_CODE_HOME`.

Under a test or check run (`VITEST`, `AGENTVILLE_TEST=1` or `AGENTVILLE_HEADLESS_TEST=1`) the server refuses to open your own
`~/.agentville-code`. Give the run a temporary folder with `AGENTVILLE_CODE_HOME` or `--base-dir`.

## Verification

Use focused checks during iteration rather than repo-wide test runs:

```sh
# Run specific test files
vp test run packages/shared/src/agentvilleCodeIdentity.test.ts

# Format, lint, typecheck, and Effect rules on changed paths
# (plain `vp check` fails because only `vp run check` loads effect-tsgo)
vp run check packages/shared/src/agentvilleCodeIdentity.ts

# Branch-level fast gate before committing or opening a PR
vp run check:changed
```

### Changes that need a packaged build

The packaged app's page has its own address, `agentville-code://app`. To its server that is another origin,
while web dev and the browser tests have one origin for both, so they can't show what breaks there.

A change to how the desktop page reaches the server, to headers, cookies, origins or the app's address lands only
after it has run in a packaged build: `install-desktop.ts --build --install-dir <dir>`, then `desktop-check.ts` on
that copy, and by hand, with `AGENTVILLE_HEADLESS_TEST=1` and a temporary home:

- The village says Live and the Team list fills.
- Renaming an agent (`PATCH`), syncing the town layout (`PUT`) and Stop in a terminal (`DELETE`) work, and the new
  name is still there after a restart.
- An artifact opens with its own pictures, styles and scripts.

### By hand: a Linux desktop (not tested yet)

No machine of ours runs a Linux desktop, so the names below are checked only by unit tests. Try each on a computer
that also has T3 Code installed, and check afterwards that T3 Code still does the same.

- **GNOME 45 or newer, Wayland.** Settings → SnapShots → turn on active-window capture, sign out and in. `gnome-extensions
  list` must show `snap-shot@code.agentville.dev`, and T3 Code's own extension if it was there. Press the shortcut over
  another window: the picture must arrive in the draft. (Before 2026-12-23 it couldn't: the extension answered only T3
  Code.)
- **KDE Plasma 6.** The same, with the helper `dev.agentville.code.KdeCapture`. Then remove it under Manage capture →
  Access → Advanced; T3 Code's helper must stay.
- **Hyprland.** The same. The helper and the config backup go under `~/.local/share/agentville-code`, and a config binding
  of T3 Code's must stay.
- **systemd.** This one has to wait for our first release: `avcode service install` refuses without one, because the
  service runs a published build. Then run `avcode service install` beside T3 Code's service. `systemctl --user status agentville-code t3code` must
  show both. Start an agent: `systemd-cgls --user` must show it under `app-agentvillecode-agents…`, not under T3 Code's
  slice. After `avcode service protect` and its undo, `90-t3code-protect.conf` must still be there. After `avcode service
  uninstall`, T3 Code's service must still run.
- **The deb package.** Install it beside T3 Code's: no file conflict, one entry each in the menu, and
  `/usr/share/doc/agentville-code/copyright` has T3 Tools' licence text.
