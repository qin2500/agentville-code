# T3 Code survey for Agentville Code

All paths are under ``. This was read-only: nothing was installed, built or run, and `~/.t3` was not touched.

## Headlines

- **Multi-account already exists.** "Provider instances" each have their own `CLAUDE_CONFIG_DIR` and usage bars. I found no automatic account switching.
- **Terminals are real PTYs**, so interactive `claude` should work, but every terminal belongs to a thread.
- **There is no plugin system.** Agentville features mean editing core files.
- **Upstream moves very fast:** about 9,700 commits in the last 30 days.
- **Data-safety trap:** from a git worktree, first dev start reads `~/.t3/userdata/statev2.sqlite` to seed itself. Pass `--no-seed` (`docs/operations/00_development.md`, `scripts/dev-runner.ts:681`).

## 1. Toolchain

**Versions:** Node 26.15.1 and pnpm 12.26.0 (`package.json`), managed by Vite+ (`vp`).

```sh
curl -fsSL https://vite.plus | bash       # docs/operations/00_development.md
vp i
vp run dev --no-seed                      # server + web; open the printed pairing URL
vp run dev:desktop                        # Electron
vp run dev:server | vp run dev:web
vp run build                              # all apps/*
vp run build:desktop
vp run dist:desktop:dmg:arm64             # unsigned DMG into release/
vp test run <files>                       # focused tests
vp run test                               # everything (upstream leaves this to CI)
vp run check [paths]                      # format, lint, typecheck, Effect rules
vp run check:changed                      # CI's fast checks
```

Plain `vp lint` and `vp check` fail on an unknown `effecttsgo` plugin (`AGENTS.md`).

**Native dependencies**

- **Rust/cargo:** optional. It builds `native/resource-monitor`; without it, dev starts without process telemetry.
- **node-pty:** prebuilt on macOS and Windows; Linux needs a compiler toolchain (`.devcontainer/devcontainer.json`).
- **Ghostty:** the WASM is committed in `packages/terminal-ghostty/src/vendor`. Zig is needed only to rebuild it (`apps/web/scripts/build-libghostty-wasm.sh`).
- **Electron 44.13.3:** has no install script. `vp run --filter @t3tools/desktop ensure:electron` fetches it (`pnpm-workspace.yaml`).
- **Xcode:** needed for mobile and icon export (Icon Composer 2+, `assets/README.md`). `apps/desktop/scripts/build-apple-speech.mjs` builds a Swift helper; I did not check whether `dev:desktop` requires it.

**Minimal loop:** `vp i`, then `vp run dev` (web) or `vp run dev:desktop`. `.env` is only for T3 Connect (`.env.example`), so leave it out. You can skip `apps/mobile`, `apps/mobile-nitro`, `apps/marketing`, `infra/relay` and `evals` when running locally. The root `check` script and CI still cover them.

**State location:** a plain clone uses `~/.t3/dev`; a linked worktree uses `<worktree>/.t3/userdata`. `--home-dir` overrides both.

## 2. Architecture

See `docs/internals/01_architecture.md`, `00_glossary.md` and `09_connection-runtime.md`. An "environment" is one server plus its machine and state; clients connect to one or more.

**Server (`apps/server`)**

- Built on Effect 4 services (`docs/internals/02_effect-services.md`; reference source in `.repos/effect`).
- Transport is Effect RPC over WebSocket at `/ws` with JSON serialization (`src/ws.ts:5143`, `:5221`; `packages/client-runtime/src/rpc/session.ts:700`). I found no `t3` WebSocket subprotocol. The `t3code://` and `t3code-dev://` schemes are the desktop app's (`apps/desktop/src/electron/ElectronProtocol.ts:19`).
- Orchestration is event-sourced: `Orchestrator` decides events, `EventSink` commits events, projections and outbox in one transaction, and `EffectWorker` runs side effects (`src/orchestration-v2/`).
- Storage is SQLite at `<T3 home>/userdata/statev2.sqlite` (`src/config.ts:162`), using `node:sqlite` and Effect's Migrator. Migrations are in `src/persistence/Migrations.ts` and `Migrations/`, currently at number 178. A fork adding migrations will collide with upstream numbering.
- Settings are in `userdata/settings.json`, schema in `packages/contracts/src/settings.ts`. Effect Schema is the schema tool for wire and settings.

**Web (`apps/web`)**

- React, Vite, TanStack Router with file routes, Tailwind 4, zustand for local UI state, and Effect atoms (`@effect/atom-react`) for server state.
- Routes are in `src/routes/`, and `routeTree.gen.ts` is generated. `__root.tsx:235` wraps pages in `AppSidebarLayout`, and `_chat.tsx` renders the `Outlet`.
- **New full-screen view (the village):**
  - Add `src/routes/_chat.village.tsx`, following `_chat.usage.tsx` or `_chat.workflows.tsx`.
  - Add the nav entry in `components/sidebar/SidebarChrome.tsx` (around line 250).
  - Update `components/sidebar/mainAppLocation.ts`, which decides which pages are "utility" pages.
- **New side panel:**
  - Add a kind to `RIGHT_PANEL_KINDS` and `RightPanelSurface` in `src/rightPanelStore.ts`.
  - Render it through `components/ChatView.tsx` and `RightPanelTabs.tsx`. The right panel is scoped to a thread.
- UI rules (design primitives, React Compiler): `docs/internals/10_web-ui.md`. `AGENTS.md` bans continuously repainting animations, which an animated village would break.

**Desktop (`apps/desktop`)**

- Electron wraps the web build and manages a bundled server (`src/backend/DesktopBackendManager.ts`, `DesktopBackendPool.ts`).
- IPC: channel names in `src/ipc/channels.ts`, handlers in `src/ipc/methods/*`, registration in `DesktopIpcHandlers.ts`. `src/preload.ts` exposes the `DesktopBridge` type from `packages/contracts/src/ipc.ts`.
- Native modules must not load on the main process startup path (`01_architecture.md`).

**Shared logic**

- `packages/contracts`: wire schemas.
- `packages/client-runtime`: connections and domain state, no React. `src/state/*.ts` exposes atoms and commands that web and mobile hooks consume.
- `packages/shared`: utilities.

## 3. Providers

**Structure:** `apps/server/src/provider/builtInDrivers.ts` registers Codex, Claude, Cursor, fx, OpenCode, Antigravity, Kiro, Pi, Muse and ACP registry agents. The adapter interface is `packages/provider-core/src/server/ProviderAdapter.ts`. Claude and Codex live in the server, at `src/orchestration-v2/Adapters/{ClaudeAdapter,CodexAdapter}.ts`; most others are in `packages/provider-*`. See `docs/internals/03_providers.md`.

**Claude**

- Uses `@anthropic-ai/claude-agent-sdk` 0.3.326 `query()`, pointed at the installed `claude` binary through `pathToClaudeCodeExecutable` (`ClaudeAdapter.ts:96`, `:1361`; `apps/server/package.json`).
- Sign-in is Claude Code's own (subscription or Console). API keys, routers and Bedrock/Vertex use per-instance environment variables (`docs/user/providers-claude.md`).

**Codex**

- Runs `codex app-server` through `packages/effect-codex-app-server`.
- One app-server process serves every Codex thread on an instance (`CodexAdapter.ts:2137`).
- Sign-in is ChatGPT or API key (`docs/user/providers-codex.md`).

**Threads and processes:** a thread is durable; a "session" is the provider runtime attached to it, and can stop and resume. `ProviderSessionManager.ts:101-104` sets idle unload timeouts (2 minutes default, 30 minutes when it cannot resume). A turn is one run inside that session.

**Accounts**

- A provider instance has its own driver, config, environment variables, accent colour and usage consent (`packages/contracts/src/providerInstance.ts`).
- Claude accounts are separated by `homePath`, which sets `CLAUDE_CONFIG_DIR` (`settings.ts:903`). Codex can use a "shadow home".
- **Constraint for auto-switching:** an existing thread can only move between Claude instances that share the same config directory (`docs/user/providers-claude.md`). Separate Claude accounts need separate directories, so mid-thread account switching is not available as-is.

**Usage and limits**

- Usage page with tokens, cost and pooled quotas across accounts (`apps/server/src/usage/`, `docs/user/usage.md`).
- Claude limits come from the SDK's `get_usage` (`provider/claudeUsageLimits.ts`). `provider/claudeResetCredits.ts` also reads `.credentials.json` and calls `/api/oauth/usage`; reset credits are unavailable for macOS Keychain logins.
- Wire shape: `packages/contracts/src/providerUsageLimits.ts`. External hubs (CLIProxyAPI) and HTTP quota sources are supported.
- On a limit hit, `orchestration-v2/usageLimitRecovery.ts` can resume the same thread after reset. It does not change account.
- "Load balancing" picks a machine by CPU and memory, not an account (`client-runtime/src/load-balancing.ts`). `fallbackModelSelection` in settings is a model default; I did not trace its exact behaviour.

**Models:** per-thread model selection (`contracts/src/model.ts`, `modelSelection.ts`), custom models per instance, and a remotely refreshed `apps/server/src/provider/model-manifest.json`.

## 4. Terminals

- **Real terminals.** The server spawns PTYs with node-pty (`apps/server/src/terminal/Manager.ts`, `NodePtyAdapter.ts`), with persistent scrollback of 5,000 lines or 8 MiB (`docs/user/terminal.md`).
- Web renders them with `libghostty-vt` compiled to WASM on a canvas (`packages/terminal-ghostty`). Mobile has a native module (`apps/mobile/modules/t3-terminal`).
- **Interactive `claude`:** it should work, since these are ordinary shells (inferred, not run). Passing `providerInstanceId` on open applies that account's `CLAUDE_CONFIG_DIR` (`Manager.ts` around line 2232; `contracts/src/terminal.ts:248`).
- **Limits:** `threadId` is required (`contracts/src/terminal.ts:236`), so a free-standing Agentville terminal needs a contract change or a host thread. I would not expect a terminal CLI session to show up as a T3 thread. There is a separate scan and import of agent sessions (`contracts/src/agentSessions.ts`).

## 5. Extension points

**Plugins:** none found for T3 itself. User-level extension is MCP servers, skills, custom ACP agents, `t3.json` project scripts (`t3.json`), themes and keybindings.

**Settings:** `packages/contracts/src/settings.ts` holds client and server schemas with decoding defaults; provider forms are generated from annotations (`makeProviderSettingsSchema`). Settings UI is `apps/web/src/components/settings/` plus `routes/_chat.settings.*.tsx`.

**Feature flags:** "Labs" toggles, listed in `CLIENT_LABS_SETTING_KEYS` (`settings.ts`) and shown in `LabsSettingsPanel.tsx`. This is the natural gate for Agentville features.

**Keybindings and command palette**

1. Command id in `contracts/src/keybindings.ts` (`STATIC_KEYBINDING_COMMANDS`).
2. Default binding in `packages/shared/src/keybindings.ts:63`.
3. Handler in `apps/web/src/shortcuts/commandPaletteCommands.ts`.
4. Palette item in `components/CommandPalette.tsx`.
5. Label in `components/settings/KeybindingsSettings.logic.ts`.

`usage.open` is a good example to copy.

**New server RPC, end to end**

1. `packages/contracts/src/rpc.ts`: add the input and result schemas, a `WS_METHODS` entry, an `Rpc.make`, and add it to `WsRpcGroup`.
2. `contracts/src/clientRpcPermissions.ts`: add to `CLIENT_GUARDED_RPC_SCOPES` if protected.
3. `apps/server`: write an Effect service and a thin handler in `ws.ts`, including its auth scope.
4. `packages/client-runtime/src/state/<domain>.ts`: wrap it, for example with `createEnvironmentRpcCommand`.
5. Web and mobile hooks and UI; `apps/web/src/i18n` for copy.
6. If agents should reach it, add an MCP tool in `apps/server/src/mcp/toolkits/`.

`provider.consumeResetCredit` is a compact trace: `rpc.ts:589` and `:916`, `ws.ts:4283`, `client-runtime/src/state/server.ts:1847`.

## 6. Feature overlap

Sources: `docs/user/*.md`, routes and `contracts`.

| Area           | What T3 has                                                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Projects       | Single repo, multi-repo folder, plain folder, scratch threads, project settings and actions                                               |
| Threads        | Pin, settle, snooze, archive, side chats, forks, groups, tags, search, pop-out windows, queue and steer                                   |
| Agents         | Many providers, mid-thread provider switch with handoff, delegation and subagents, T3 MCP tools                                           |
| Goals          | `/goal` control message and a `goal` field on threads (`contracts/src/orchestrationV2.ts:812`, `:1470`). Per-provider support not checked |
| Automation     | Scheduled tasks, webhooks, workflows page with inbox (`components/workflows/`)                                                            |
| Code           | Checkpoints as hidden git refs with restore, turn and branch diffs, file editor, inline review comments, worktrees                        |
| PRs            | `/pull-requests` page, review guides, stacks, PR watching, one-click PR. This is the data behind a "harbour"                              |
| Source control | GitHub, GitLab, Forgejo/Gitea, Bitbucket, Azure DevOps, GitCafe, Cursor Origin, TanStack Source (`packages/source-control-*`)             |
| Issues         | Linear and Jira packages, `/issues` page                                                                                                  |
| Remote         | LAN, Tailscale, SSH, T3 Connect relay, linked environments, guest links, background service (`docs/internals/05_remote.md`)               |
| Tools          | Terminals, built-in browser and preview, device simulators, voice input, read aloud, screen snapshots                                     |
| Notifications  | Desktop, mobile push, Live Activities, home-screen widgets                                                                                |
| Usage          | Tokens, cost, limits, hubs                                                                                                                |

**Useful for the village:** thread and project "shells" in `client-runtime/src/state/` (`shell.ts`, `environmentShells.ts`, `entities.ts`) give live status across environments. `contracts/src/milestones.ts` provides coarse events such as turn ended or waiting on a person.

## 7. Fork risks and rebrand

**Churn:** 22,746 commits since 2026-02-07; 9,698 in the last 30 days (roughly 300-500 a day, mostly PR-numbered). Head is 2026-12-22. Merge often, pin to release points, and keep Agentville code in new packages, routes and files. The `upstream` remote is configured, but no upstream refs are fetched locally, so I could not measure divergence.

**Likely conflict hotspots:** `ws.ts` (over 5,000 lines), `contracts/src/rpc.ts` (about 3,000), `orchestrationV2.ts` (about 5,500), `settings.ts` (about 2,600), `ChatView.tsx`, migration numbering.

**Size:** 1,847 tracked files in server, 2,258 in web, 1,547 in mobile; about 1.7M lines of non-test TypeScript in apps and packages (includes generated and translation files). `.repos/` adds about 24k vendored files and `.git` is 2.1 GB.

**Rules worth relaxing** (in `AGENTS.md`, `docs/internals/18_client-parity.md`, `.coderabbit.config.ts`, `.macroscope/`):

- Every feature ships on web, desktop, mobile and mobile-nitro in the same PR.
- Every provider adapter needs a decision.
- Every user capability is exposed to MCP tools and scheduled tasks.
- All copy is translated.

I suggest a fork section in `AGENTS.md` scoping Agentville features to web and desktop, and disabling unused workflows. There are over 30 in `.github/workflows/`, including release, relay deploy and mobile builds.

**Rebrand is required to distribute:** `TRADEMARK.md` says to remove the T3 name, logos and icons and state clearly that the fork is unofficial.

| What               | Where                                                                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product name       | `apps/desktop/package.json:48`, `apps/desktop/src/app/DesktopEnvironment.ts:92`, `apps/web/src/branding.ts:22`, `apps/web/index.html:743`, `scripts/build-desktop-artifact.ts:2906` |
| Bundle ids         | `build-desktop-artifact.ts:68`, `DesktopEnvironment.ts:240`, `apps/mobile/app.config.ts:76-95`; nitro uses `com.t3tools.nitrotrial`                                                 |
| URL schemes        | `ElectronProtocol.ts:19-20`, `apps/mobile/app.config.ts`, `packages/shared/src/promptLinks.ts:233`                                                                                  |
| Icons and wordmark | `assets/{dev,nightly,prod}`, `vp run icons:export`, `components/T3Wordmark.tsx`, `T3AppIcon.tsx`, `apps/web/public`                                                                 |
| Marketing and docs | `apps/marketing`, `docs/user`                                                                                                                                                       |
| CLI and installers | `apps/server/package.json` (`t3` bin), `scripts/install.sh`, `install.ps1`, `npm-launcher`, `packaging/`                                                                            |
| Hosted services    | `app.t3.codes`, `relay.t3.codes`, Clerk keys (`.env.example`), telemetry (`docs/internals/08_product-analytics.md`)                                                                 |

- The string "T3 Code" appears in about 220 server files, 130 web, 85 desktop, 80 mobile and 55 nitro (tests and translations included).
- Keep internal `@t3tools/*` package names and `T3CODE_*` variables, since renaming them would conflict on nearly every merge.
- **Change the default data directory** (`~/.t3`, see `packages/shared/src/devHome.ts` and `dev-runner.ts`) before running a packaged fork next to real T3 Code, or they will share data.
- I did not audit the auto-update feed or telemetry endpoints. Check both before shipping, so the fork does not update from or report to upstream.

## Questions to settle in planning

1. Web and desktop only, or mobile too?
2. Auto-switching: move threads between accounts (needs a way around the shared-config-dir limit), or choose the account only when a thread starts?
3. Should terminals stay thread-scoped, or should the village have free-standing ones?
4. Should Agentville state live in T3's SQLite (migration numbering conflicts) or a separate store?
