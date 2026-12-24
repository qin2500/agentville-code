# Install Agentville Code

> **These guides come from T3 Code**, which Agentville Code is an unofficial fork of, and they still use its name in many places. Don't install T3 Code from its website, a package manager or npm for this app: that is a separate program with its own data. Agentville Code doesn't use T3 Code's phone apps, website or T3 Connect either.

Agentville Code runs coding agents on your computer (or server) and lets you control them from the desktop app or a browser. Install it on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch T3 Code first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## From a checkout

Agentville Code publishes no downloads yet, so build it from its repository. You need git and [Vite+](https://viteplus.dev), which brings the right Node.js.

```sh
git clone https://github.com/qin2500/agentville-code
cd agentville-code
vp i
node scripts/agentville/install-desktop.ts --build
```

The last command builds the desktop app and installs it for you: in `~/Applications` on macOS, and in `%LOCALAPPDATA%\Programs\Agentville Code` on Windows. See the [development guide](../agentville/DEV.md) for more, such as Linux and the browser version.

## Command line

The command is `avcode`. The desktop app offers to set it up. On a machine without the desktop app, [build it from a checkout](../agentville/DEV.md#ssh-hosts).

| Task                          | Command                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| Start server and open web app | `avcode` (or `avcode ./my-project`)                                         |
| Start server without browser  | `avcode serve`                                                              |
| Reach it from other devices   | `avcode serve --lan` ([Remote access](./remote-access.md))                  |
| Update                        | Pull and build again ([Updating](./updating.md))                            |
| Reclaim database space        | `avcode doctor` ([Details](./background-service.md#reclaim-database-space)) |

If `avcode` reports a server is already running, connect with `avcode pair` or pass a separate `--base-dir`. Run `avcode --help` for all commands.

### The `avcode` command in the desktop app

The desktop app bundles `avcode` and sets it up on first launch (manage anytime under **Settings → About → avcode command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `avcode app` (or `avcode app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). T3 Code manages its own server runtime inside WSL automatically. With **WSL only** on, the `avcode` command installs inside that distro, where it uses the same server and data as the app.

## Phone

Agentville Code has no phone app. Open it in your phone's browser instead: see [Pair over a LAN or private network](./remote-access.md#pair-over-a-lan-or-private-network).

## Providers

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during T3 Code's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 avcode serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how T3 Code works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating T3 Code](./updating.md): keep apps, servers, and providers up to date.
