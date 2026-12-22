# Agentville Code: implementation plan

Status: proposal. Sources: `docs/agentville/parity-checklist.md` (145 items) and `docs/agentville/t3-survey.md`, plus my own reading of both repos. Agentville paths are relative to the Agentville repo, T3 paths to the fork. Nothing was run.

## 1. Architecture decision

### 1.1 Decision

Agentville's server runs **unchanged as a separate "engine" process**. T3's server starts or adopts it and exposes it to clients through an **authenticated reverse proxy at `/api/agentville/*`** (HTTP and WebSocket). The proxy follows the pattern of the existing `apps/server/src/device/DeviceHubProxy.ts`, and because it sits under `/api/`, Vite's dev proxy already covers it. The "thin RPC" is Agentville's existing REST API, typed on the fork side with Effect Schemas.

A small **bridge** service in T3's server tells the engine which sessions are T3 threads. It also receives a few commands back: account switched, deliver a message, stop, continue. The UI is rewritten in React under `apps/web/src/agentville/`. It mounts `@matthxie/switchboard-city` for the village and imports Agentville's DOM-free web modules for logic. Twenty-six such modules have no DOM access; the ones worth reusing include `tree-model.js`, `mux-model.js`, `order.js`, `quiet.js`, `broadcast-match.js`, `acct-items.js`, `reset-glow.js`, `notify.js` and `browser-model.js`.

```
~/.claude ~/.codex ~/.gemini  keychain  agents' tools (tools/agentville, notify, gateway → 127.0.0.1:5275)
        │                         │
   ┌────▼─────────────────────────▼─────┐  bridge WS /api/t3/bridge   ┌──────────────────────────────┐
   │ Agentville engine (server/*.mjs)   │◄───────────────────────────►│ T3 server (apps/server)      │
   │ 127.0.0.1:5275, ~/.config/agentville│                             │ AgentvilleEngine (supervisor)│
   └────────────────────────────────────┘◄──── /api/agentville/* ─────│ AgentvilleProxy, Bridge      │
                                                                       └──────────────┬───────────────┘
                                                               web / desktop renderer │ (T3 auth)
```

### 1.2 Why

- **Time to parity.** The engine is about 19k lines of `server/*.mjs` with about 196 `node --test` files. They encode undocumented Claude internals: job `state.json`, `~/.claude/sessions`, `claude respawn`, peer sockets and keychain handling. Reusing them makes sections A, F, G and H and the server half of B match by construction. What's left is UI work.
- **Risk to the daily workflow.** Account switching, rollback, the canary and auto-switch run the same code the user runs today.
- **The engine needs port 5275 anyway.** Agents' tools default to `AGENTVILLE_PORT || 5275` (`tools/agentville.mjs:27`, `tools/notify.mjs`, `tools/gateway.mjs`, `tools/browser.mjs`), so something must answer there.
- **Process isolation.** The engine does synchronous scans, a full transcript read on its first scan, and catch-all error handlers. It should not share T3's event loop or restart whenever T3's server does.
- **Upstream merge cost.** Agentville code stays in new packages and directories. The hotspot edits are listed in §1.9. `contracts/rpc.ts`, `ws.ts`, `orchestrationV2.ts` and `settings.ts` are not touched.

### 1.3 Rejected options

- **Rewrite as Effect services in `apps/server`.** Months of agent work; the Claude internals would have to be re-derived; one RPC per endpoint means about 70 edits each to `rpc.ts` and `ws.ts`; and Agentville keeps evolving, so we would maintain two copies. Single modules can still be ported later where deep T3 integration pays off.
- **Import `createServer` into T3's process.** The engine would share T3's event loop, restart with every T3 server restart (killing PTYs and the sampler), and crash with it.
- **Typed WS RPC per method in `contracts/rpc.ts`.** Same hotspot cost. The proxy reuses T3's auth (`authenticateMediaRequest`, scopes).
- **Per-instance `CLAUDE_CONFIG_DIR` auto-switching.** Your default 2: a thread can't move between instances.
- **Agentville as an npm git dependency.** Its package has Electron 45, Playwright and a `prepack` build. Use a git subtree instead (§1.4).
- **Classic UI in an iframe as the product.** It would keep two UIs and cause origin and auth problems. The legacy app stays available as a **fallback client** of the same engine during the transition (§1.6).

### 1.4 Where code lives

- **The engine's source of truth is the Agentville repo.** Engine changes land there first, in a single **engine lane**: only WPs E1 and BRIDGE edit it. They work in a separate clone (for example `a separate engine-dev clone`), **never in `agentville-live`**. The fork imports it with `git subtree add/pull --squash --prefix packages/agentville-engine/upstream`. Nothing under `upstream/` is edited locally; `packages/agentville-engine/scripts/vendor-check.mjs` enforces this.
- **New packages:**
  - `packages/agentville-engine` (`@agentville/engine`): the subtree, `bin/engine.mjs`, and runtime deps (`ws`, `@xterm/headless`, `@xterm/addon-serialize`, and `node-pty` pinned to the workspace's patched `1.2.0-beta.15`).
  - `packages/agentville-contracts` (`@agentville/contracts`).
  - `packages/agentville-client` (`@agentville/client`, no React).

  `pnpm-workspace.yaml` already globs `packages/*`, and `upstream/` sits one level deeper, so it doesn't become a workspace package.

- **Fork code:** `apps/server/src/agentville/`, `apps/web/src/agentville/`, `apps/web/src/routes/_chat.village.tsx` and `_chat.settings.agentville.tsx`, and `apps/desktop/src/agentville/`.
- **Settings:** Agentville settings stay in the engine's data directory (no change to `settings.ts`). Client preferences go in `apps/web/src/agentville/prefs.ts`, a zustand store persisted under `agentville.*` keys. Engine mode goes in `<fork home>/agentville.json`.

### 1.5 How threads and agents appear, and how launching works

- **Discovery is unchanged.** The engine scans everything: `claude --bg` jobs, interactive sessions, subagents, Codex, Gemini/agy. T3's Claude threads already write transcripts to the default `~/.claude/projects` (`ClaudeAdapter.ts:1550`), and Codex app-server threads write to `~/.codex`, so the engine sees them.
- **The bridge adds ownership.** `AgentvilleBridge` reads thread state from `ProjectionStore.ts` (ProjectionStoreV2) and pushes **metadata only**: title, project path, provider instance, `providerThreadId`, run status, needs-you and parent. That keeps privacy invariant A13. The engine then:
  - tags each matching scanned agent with `owner:'t3'` and `t3:{environmentId, threadId}`;
  - creates synthetic agents for threads its scans can't see (Cursor, OpenCode, Pi, and so on), mapping buckets as follows: run active → building; approval or question pending → stalled "Needs a click"; error → stalled; turn ended and unsettled → stalled "awaiting your reply"; settled → resting;
  - places T3 threads and background jobs in the same neighbourhood when they share a project path. Delegated child threads become subs in their lead's yard.
- **Safety guard.** The engine refuses or reroutes every mutating action on an agent with `owner:'t3'`: `claude stop`, fork, the permission-mode rewrite, attach/resume/open-in-terminal, respawn (from restore, gateway or account switch), peer-socket delivery and switch-compaction. These go to the bridge as `thread.stop`, `thread.deliver` and `thread.continue`, or come back as "managed by a T3 thread".
- **Activation.** Double-clicking a T3 thread opens its chat route. Double-clicking a background job opens the engine's built-in terminal, as today.
- **Launching.**
  - The village's **New agent** dialog keeps B1 exactly as it is: a `claude --bg` job with a command preview. It is the default target.
  - The same dialog gains a second target, **T3 thread**, which uses `client-runtime` thread-create plus first-turn commands.
  - T3's own New thread is unchanged and shows up through the bridge.
  - Agents starting agents (B20) is unchanged and goes through the engine.

### 1.6 Coexistence: single-owner rule

**Exactly one engine per user on this Mac.** It is the only process that:

- writes Claude credentials or the keychain;
- runs the usage sampler or auto-switch;
- stops, respawns or restores jobs;
- routes gateway mail;
- toggles VPN or DNS;
- owns built-in PTYs.

**What counts as owning it:** listening on `127.0.0.1:5275` **and** holding `~/.config/agentville/engine.lock` (pid, owner, version, port). E1 adds the lock. Everything else is a client: the legacy Agentville window (whose shell already reuses a server on 5275), Agentville Code's UI, and agents' CLI tools.

- **Engine mode** is `attach` (the default) or `own`.
  - **attach:** Agentville Code probes `/api/engine` on 5275 and proxies to whatever answers. It **never spawns**, even if the engine disappears briefly; a legacy "Update now" restarts the engine with exit 75, and the fork waits and shows a banner.
  - **own:** the fork spawns its engine only when the lock is free.
  - **Cutover** stops the legacy server, then flips the mode with a confirm dialog.
- **Both apps share the data directory** (`~/.config/agentville`), so there is one set of accounts, overrides, Important marks and handoffs. E1 adds a data high-water mark: an engine refuses to start against data written by a newer major version.
- **T3's own account actions are fenced.** While an engine with saved accounts is present, T3's Claude sign-in and sign-out for the default instance (`apps/server/src/provider/ClaudeAuth.ts` login at `:249`, logout at `:367`) are refused, with a link to Agentville's Account menu. Otherwise T3 could log the keychain out from under the switcher.
- **A real T3 Code install** keeps `~/.t3`, its own scheme and its own CLI shim. It isn't bridged, and its sessions appear as plain discovered sessions, as they do in Agentville today.

### 1.7 Accounts (your default 2)

The engine switches the single default login as it does today. When the engine sends `account.switched`, the bridge calls `ProviderSessionManager.releaseUnlessBusy` (`orchestration-v2/ProviderSessionManager.ts:4160`) for every loaded thread on a Claude instance whose config directory is `~/.claude`. Busy threads are released when their turn ends (milestone subscription), so their next turn spawns a process with the new login: the same turn-boundary semantics as job respawns.

The engine's switch report (F6) lists T3 threads next to terminal sessions. After a switch away from an exhausted account, threads stopped with `usage_limit` get `thread.continue` (F17). T3 instances with their own `homePath` are left alone; that is documented, not hidden.

### 1.8 Terminals (your default 3)

Agentville terminals stay **engine-owned**: agent-attached, "+ Terminal", "+ Claude", observer and gateway. The engine already handles ticketed WebSockets, screen snapshots on reattach, re-attach after a respawn, keeping the last few alive and ending idle ones. All of it is proxied.

The renderer is T3's `@t3tools/terminal-ghostty` surface, fed by a new transport adapter, so the app has one terminal look. A one-day spike in TERM-A decides whether that works. If the surface can't be driven outside T3's thread-terminal state, use `@xterm/xterm` with Agentville's `web/src/term.js` key handling, scoped to `apps/web/src/agentville/terminal/`. T3's thread terminals are unchanged.

### 1.9 UI and the animation rule

- **Route.** `/village` (`_chat.village.tsx`) is the Agentville home: the top bar (counters, spend, account, banners), the panel (full, docked or collapsed, with Team/Tree/Models tabs) and the village canvas, plus terminal and browser areas inside the same layout. A preference, on by default, makes the index route open `/village`. Agentville's peek column (C16) lives inside this route. An extra right-panel kind, `village`, shows a still peek beside a chat thread.
- **Mount.** `VillageCanvas.tsx` creates the root, canvas, labels and quiet-note elements, then calls `createVillage(host, { elements, store: webStore(localStorage), world, assetsBase, fps })`. Each poll calls `update(toSnapshot(payload, opts))` through `@matthxie/switchboard-city/adapters/agentville`. React never enters the render loop.
- **Scoped exception for the fork's `AGENTS.md`:**
  - Only the village canvas (`apps/web/src/agentville/village/**`) may run ambient animation, at **at most 8 fps** through the package's `fps` option.
  - Only while visible: the route is mounted, `document.visibilityState` is visible, the canvas intersects the viewport, and the panel doesn't cover it (`visible()` → `isActive`).
  - When hidden it calls `setActive(false)`, plus `release()` after 60 s.
  - `fps` is 0 under `prefers-reduced-motion`, with the "Still village" preference, and in every peek instance.
  - Camera tweens may run at display rate only while a tween is in progress.
  - Budget: measured with `upstream/tools/perf` and `docs/internals/16_performance-regressions.md`, and no worse than legacy Agentville on the same fixture.
- **React views.** Everything the user sees is rewritten as React: panel, tree, models, menus, dialogs, account menu, spend, banners, terminals and splits, browser, artifacts, fleet, handoffs, gateway and settings. Nothing from the classic page is embedded. Only the switchboard-city canvas and pure logic modules are reused.
- **Seams that avoid contention between WPs.** These registries live in `apps/web/src/agentville/registry/` and use `import.meta.glob` over `commands/`, `agentActions/`, `topbar/` and `settingsSections/`. V1 wires the T3 hotspots once; later WPs add files only.
- **Hotspot ledger** (tracked in `docs/agentville/UPSTREAM.md`):
  - `apps/server/src/server.ts`: one layer.
  - Sidebar: `components/sidebar/SidebarChrome.tsx`, `mainAppLocation.ts`.
  - Keybindings, five files: `contracts/src/keybindings.ts`, `shared/src/keybindings.ts`, `shortcuts/commandPaletteCommands.ts`, `components/CommandPalette.tsx`, `settings/KeybindingsSettings.logic.ts`.
  - Right panel: `rightPanelStore.ts`, `RightPanelTabs.tsx`.
  - `apps/web/vite.config.ts`: one plugin import.
  - `ClaudeAuth.ts`: guard.
  - Rebrand and home-directory files (P0-2, P0-3).

### 1.10 Toolchain (Mac with Node 24, 61 GB free)

- Install Vite+ per user with `curl -fsSL https://vite.plus | bash`. `vp` provides the pinned Node 26.15.1 and pnpm 12.26.0 from `package.json` (`docs/operations/00_development.md`). Don't `brew install node`, and don't change the nvm or system default.
- In a new shell **outside** the repo, check that `node -v` still reports v24. If the installer puts a Node shim first on PATH that doesn't fall back to the system Node, drop that PATH line and run everything through `vp`.
- Run `vp i`. Fetch Electron only for desktop work (`vp run --filter @t3tools/desktop ensure:electron`). Rust, Xcode, Zig and mobile toolchains are optional or skipped.
- Always pass `--no-seed --home-dir ~/.agentville-code/dev` until P0-2 lands.
- Disk: `.git` is already about 2.1 GB. Expect roughly 5–8 GB for `node_modules`, Electron and builds. The pnpm store is shared across worktrees.

## 2. Phases

- **Phase 0, foundation** (about 3 days, all in parallel): P0-1 to P0-4. E1 starts alongside, in the Agentville repo.
- **Phase 1, vertical slice** (about 1 week): E1, E2, S1, C0, S2, V1.
  - **Slice acceptance, attach mode:**
    - With legacy Agentville running on 5275, `vp run dev --no-seed` opens `/village`.
    - It shows the same visible agent ids as legacy `/api/agents` after `adapters/agentville` filtering, refreshed within 2 s.
    - A Replay-provider T3 thread appears as a villager in its project, tagged `owner:'t3'`, and double-clicking opens the thread.
  - **Slice acceptance, own mode:** with legacy stopped and the fork in `own`, the fork spawns the engine and the view is the same.
  - **Loop and safety:** `village.describe().loop` shows 0 frames while the route or document is hidden. No mutating engine call is possible from a remote connection.
- **Phase 2, parity wave 1: the daily driver** (about 2 weeks, 11 WPs in parallel): PANEL-A, PANEL-B, MENU, VIL-A, VIL-B, ACT, TERM-A, then TERM-B, ACCT-A, ACCT-B, BRIDGE.
- **Phase 3, parity wave 2** (about 1.5 weeks, in parallel): NOTIF, BROWSE, FLEET, PROV, GATE, DESK. QA runs throughout Phases 2–3.
- **Phase 4, cutover:**
  - CUT: switch to `own`. The legacy app stays installed as an attach-only fallback for 2 weeks, then is retired; the `agentville-live` checkout is kept.
  - WIN: Windows (I12, and Windows parts of B2, B6, F1).

## 3. Work packages

Each WP is one agent, 1–3 days. "Owns" means exclusive ownership. All fork WPs work in sibling worktrees (per `AGENTS.md`). Tests never bind 5275 or touch `~/.config/agentville`: they use `AGENTVILLE_TEST=1`, a temporary `AGENTVILLE_DATA_DIR`, fixture homes from `upstream/test/fixtures/make-home.mjs`, `AGENTVILLE_FAKE_BIN` and random ports.

**P0-1 Toolchain and dev loop** (1 day, parallel)

- **Covers:** I14 (dev part).
- **Owns:** `docs/agentville/DEV.md`, `scripts/agentville/doctor.ts`. The doctor checks vp, which Node is used inside and outside the repo, disk, port 5275, and whether legacy Agentville is running.
- **Acceptance:** `vp i` and `vp run dev --no-seed --home-dir …` run a Replay thread. The system Node is unchanged.

**P0-2 Isolation and identity** (2–3 days, parallel)

- **Covers:** I13 (T3 side).
- **Owns:**
  - New `packages/shared/src/agentvilleCodeIdentity.ts`, with home dir `~/.agentville-code`, bundle id, scheme `agentville-code://` and CLI name `avcode`.
  - Edits to `packages/shared/src/devHome.ts`, `apps/desktop/src/app/DesktopStatePaths.ts`, `apps/server/src/os-jank.ts`, `apps/server/src/cli/browser.ts`, `scripts/dev-runner.ts` (no seeding from `~/.t3`), `scripts/setup-worktree.ts`, `apps/web/vite/desktopFrontend.ts`, `apps/desktop/package.json`, `apps/desktop/src/app/DesktopEnvironment.ts`, `apps/desktop/src/electron/ElectronProtocol.ts`, `packages/shared/src/promptLinks.ts`, `scripts/build-desktop-artifact.ts` and `apps/server/package.json` (bin).
  - Disabling `apps/desktop/src/updates/DesktopUpdates.ts`'s feed, telemetry and the T3 Connect/Clerk defaults.
- **Provides:** the identity constants.
- **Tests:** unit test that no default path resolves under `~/.t3`.
- **Acceptance:** the fork's desktop app and a real T3 install run side by side with separate userData, scheme, CLI shim and ports. A 10-minute capture shows no requests to `*.t3.codes` or the update feed.

**P0-3 Rebrand** (2 days, parallel)

- **Covers:** I9.
- **Owns:** `apps/web/src/branding.ts`, `apps/web/index.html`, the contents of `components/T3Wordmark.tsx` and `T3AppIcon.tsx`, `assets/{dev,nightly,prod}`, `apps/web/public` icons, the copy in `_chat.settings.about.tsx`, `README.md` and the `en.json` product strings. It also ports Agentville's `tools/icon` to `scripts/agentville/icon/` so the pixel icon is drawn in code.
- **Acceptance:** About and README say "Agentville Code, an unofficial fork based on the T3 Code source code". A grep shows no user-visible "T3 Code" in web, desktop or `en.json` (allowlist for code ids and tests).

**P0-4 Fork governance and CI** (1–2 days, parallel)

- **Owns:**
  - A new top section of `AGENTS.md`: web and desktop only for Agentville features; the animation exception; i18n as English-only for Agentville copy, with keys in `en.json` and other locales falling back; Agentville capabilities reach agents through the engine's CLI tools, not T3 MCP; the engine lane; `docs/agentville/` exempt from the no-plans rule.
  - `docs/agentville/UPSTREAM.md`: merge from upstream release tags weekly, plus the hotspot ledger.
  - `.github/workflows/agentville.yml`: `check:changed`, engine tests, vendor check, parity report.
  - `docs/agentville/parity-status.json` and `scripts/agentville/parity-report.ts`.
- **CI trimming:** turn off upstream workflows with `gh workflow disable` (mobile-_, relay-_, release*, publish-aur, deploy-relay, web-preview, desktop-macos-preview*, the pr-_/issue-_ bots and ci.yml) rather than deleting files, which would conflict on every merge.
- **Acceptance:** the report lists 145 items as todo, and the workflow is green on a no-op PR.

**E1 Engine embedding** (Agentville repo, 2–3 days; starts in Phase 0)

- **Covers:** J3 and J4 (kept intact), I13 (engine side).
- **Owns:** new `server/engine.mjs` (lock, info, data high-water mark) and `server/t3-bridge.mjs` (thread-facts store, WS endpoint, merge into the snapshot, `owner:'t3'` guard), plus small hooks in `server/serve.mjs` and `server/cli.mjs`. The `cli.mjs` hook adds `AGENTVILLE_HEADLESS=1`, which skips the `web/dist` build.
- **Provides:**
  - `GET /api/engine` → `{engine, version, apiVersion, owner, pid, port, startedAt, features[]}`.
  - Proxy trust through `AGENTVILLE_PROXY_SECRET`: `x-agentville-proxy: <secret>` counts as `X-Agentville-UI`, and a bare `X-Agentville-UI` is no longer enough when a secret is set.
  - WS `/api/t3/bridge`. T3 to engine: `threads.replace`, `threads.patch`, `result`. Engine to T3: `account.switched`, `thread.deliver`, `thread.stop`, `thread.continue`.
  - Agent fields `owner` and `t3`.
- **Tests:** `test/engine.test.mjs` (a second engine refuses), `test/t3-bridge.test.mjs` (merge, synthetic agents, refusal of each guarded action).
- **Acceptance:** the full suite passes on Node 24 and 26, and the legacy UI is unchanged.

**E2 Engine package** (1–2 days; needs E1 pin and P0-1)

- **Covers:** A1, A2, J4 (parity by construction).
- **Owns:** `packages/agentville-engine/**`.
- **Provides:** the `bin/engine.mjs` contract (env: `AGENTVILLE_PORT`, `AGENTVILLE_DATA_DIR`, `AGENTVILLE_PROXY_SECRET`, `AGENTVILLE_ENGINE_OWNER=agentville-code`, headless) and the scripts `test:engine` (runs `upstream/test/*.test.mjs`) and `vendor-check`.
- **Acceptance:** the engine tests pass under vp's Node 26 with the workspace node-pty.

**S1 Server: supervisor and proxy** (2–3 days; needs E2, which a fake engine can stand in for)

- **Covers:** I1 (server part), J3.
- **Owns:** `apps/server/src/agentville/{AgentvilleEngine.ts, AgentvilleProxy.ts, config.ts, layer.ts}` and one line in `server.ts`.
- **Provides:**
  - Effect service `AgentvilleEngine` (`status`, `restart`, `baseUrl`).
  - Route `/api/agentville/*` to the engine's `/api/*`, plus `/api/agentville/_status` → `{mode, engine, health}`.
  - Proxy behaviour: strip client `x-agentville-*`, cookies and auth headers; rewrite Host and Origin; inject the UI and proxy headers only for an authenticated operate scope; reads allowed with read scope; refuse non-local connections in v1.
  - `/artifact-view/*` is served with `CSP: sandbox allow-scripts`.
- **Tests:** header rewriting, WS upgrade, remote refusal, adopt / spawn / refuse / attach-never-spawns.

**C0 Contracts and client** (2 days; needs E2)

- **Owns:** `packages/agentville-contracts/src/{index,engine,agents,bridge}.ts`, plus one stub file per domain: accounts, spend, terminals, fleet, gateway, providers, handoffs, browser, artifacts, notify. Each later WP owns its domain file. Also owns `packages/agentville-client/**`.
- **Provides:**
  - `ENGINE_API_VERSION`, `EngineInfo`, `AgentsSnapshot`, `Agent`, `BridgeMessage`.
  - `createEngineClient()` with typed get/post.
  - `agentsStore`: 2 s when visible, 15 s when hidden, with backoff.
  - Re-exports of the pure upstream web modules.
- **Tests:** schemas decode the upstream fixture payloads; backoff behaviour.

**S2 Bridge-lite** (1–2 days; needs E1 and S1)

- **Covers:** the T3 side of A1 and A13.
- **Owns:** `apps/server/src/agentville/AgentvilleBridge.ts`.
- **Provides:** debounced `threads.replace` and `threads.patch` (metadata only).
- **Tests:** a projection fixture produces the expected facts, and no message text appears in any frame.

**V1 Village route slice** (2–3 days; needs C0)

- **Covers:** C1, C4 and C5 (partial).
- **Owns:** `routes/_chat.village.tsx`, `apps/web/src/agentville/{shell,village,registry,prefs.ts}`, the hotspot wiring (sidebar, keybindings, `vite.config.ts` plugin for assets and the mods index, and the `_chat.index.tsx` landing preference) and the switchboard-city git dependency `#v0.1.10` in `apps/web/package.json`.
- **Provides:** the registries and `AgentvilleLayout` slots.
- **Acceptance:** the slice acceptance in §2.

**PANEL-A Team view and panel chrome** (3 days)

- **Covers:** D1, D4, D8–D12, D14, D15, A3, A4, A8–A12, A13 (UI).
- **Owns:** `agentville/panel/**`, `agentville/topbar/counters*`.
- **Tests:** browser tests on fixture snapshots; the classify matrix is ported from `e2e/classify-matrix.spec.mjs`.

**PANEL-B Tree and Models** (2–3 days)

- **Covers:** D2, D3, G5.
- **Owns:** `agentville/tree/**`, `agentville/models/**`.
- **Acceptance:** a virtualized tree with 1,000 agents stays under the frame budget.

**MENU Agent menu and sheet** (2 days)

- **Covers:** D5–D7, D13, A5–A7.
- **Owns:** `agentville/menu/**`, `registry/agentActions/core.ts`.
- **Provides:** the `AgentAction` type (id, label, when, run).
- **Tests:** a port of `e2e/ctxmenu.spec.mjs`, the cycle-refusal edit, and the `#agent=` deep link.

**VIL-A Village behaviour** (3 days)

- **Covers:** C2–C10, C14–C16, plus importing the town layout from the engine's `/api/world-plan` (so it matches the legacy layout) and the chat right-panel peek.
- **Owns:** `agentville/village/**`, edits to `rightPanelStore.ts` and `RightPanelTabs.tsx`.
- **Acceptance:** the same layout as legacy for the fixture, a perf report, and 0 frames when hidden.

**VIL-B Harbour, worlds, mods** (2–3 days)

- **Covers:** C11–C13, C17, C18. The decision on C17 is in §5.
- **Owns:** `agentville/dock/**`, `agentville/worlds/**`, `apps/web/vite/agentvilleMods.ts`.
- **Tests:** ports of `e2e/engine-harbour.spec.mjs` and `engine-city-cap.spec.mjs`; mods load from `upstream/mods`.

**ACT Launch and actions** (2–3 days)

- **Covers:** B1–B7, B20, B21.
- **Owns:** `agentville/launch/**`, `registry/agentActions/act-*.ts`, `contracts/src/actions.ts`.
- **Acceptance:** the command preview is byte-identical to legacy; a launch with the T3-thread target creates a thread; open on a live session never resumes it a second time.

**TERM-A Engine terminals** (3 days)

- **Covers:** B8–B11, B22.
- **Owns:** `agentville/terminal/**`, `contracts/src/terminals.ts`.
- **Gate:** the Ghostty-or-xterm spike on day 1.
- **Tests:** reattach snapshot, sleep/reconnect, key hold, respawn reattach, the B11 key matrix.

**TERM-B Splits and panes** (2–3 days; needs TERM-A)

- **Covers:** B12–B15.
- **Owns:** `agentville/mux/**`, `agentville/panes/**`.
- **Acceptance:** Ghostty layout pop-out on a real Mac.

**ACCT-A Accounts menu** (3 days)

- **Covers:** F1–F7, F16, F17 (UI).
- **Owns:** `agentville/accounts/**`, `contracts/src/accounts.ts`.
- **Tests:** a port of `e2e/account.spec.mjs` against the fake Anthropic and fake home. Real-keychain checks are manual (§4).

**ACCT-B Usage, auto-switch, network** (3 days)

- **Covers:** F8–F15, F18–F29.
- **Owns:** `agentville/usage/**`, `registry/settingsSections/{autoswitch,pool,network,vpn,dns,pause}.tsx`, `contracts/src/spend.ts`.

**BRIDGE Full T3 integration** (3 days; engine lane, needs S2)

- **Covers:** F6 and F17 for T3 threads; B3, B4, B16 and B17 when the target is a T3 thread.
- **Owns:** `apps/server/src/agentville/AgentvilleBridge*.ts`, the guard in `ClaudeAuth.ts`, and the Agentville `server/t3-bridge.mjs` routing.
- **Tests:** a switch releases idle sessions at once and busy ones at turn end; a deliver into a Replay thread; T3 sign-out is refused while accounts exist.

**NOTIF** (2 days)

- **Covers:** E1–E5.
- **Owns:** `agentville/notify/**`. It uses T3's existing desktop notification path where callable from web, otherwise the Notification API.

**BROWSE** (3 days)

- **Covers:** E6–E11.
- **Owns:** `agentville/browser/**`, `agentville/artifacts/**`. It reuses T3's `browser/HostedBrowserWebview.tsx` if that mounts outside a thread. The artifact iframe must have no `allow-same-origin`.

**FLEET** (2–3 days)

- **Covers:** B16–B19.
- **Owns:** `agentville/fleet/**`. Port of `e2e/broadcast.spec.mjs`.

**PROV** (2 days)

- **Covers:** G1–G4, G6–G9.
- **Owns:** `agentville/providers/**`, `agentville/handoffs/**`.

**GATE** (2–3 days)

- **Covers:** H1–H8.
- **Owns:** `agentville/gateway/**`.

**DESK** (3 days)

- **Covers:** I1–I8, I10, I11, I14, J1, J2.
- **Owns:** `apps/desktop/src/agentville/**` (engine menu items: Restart Engine, Show Engine Log; close-to-hide; offer-restart dialog), engine packaging in `scripts/build-desktop-artifact.ts` (handed over by P0-2; node-pty and `.applescript` unpacked), `scripts/agentville/install-desktop.ts` (ad-hoc signing into `~/Applications`), and `scripts/agentville/update.ts`, the fork's update check against its own origin.

**QA Parity harness** (continuous, about 3 days total)

- **Covers:** J5, J6.
- **Owns:** `apps/web/test/agentville/e2e/**`, `scripts/agentville/parity-shots.ts`.

**CUT / WIN**: Phase 4, as described in §2.

**Parallelism.**

- Phase 0: everything runs in parallel, including E1.
- Phase 1: S1 and C0 run in parallel after E2; S2 after S1; V1 after C0.
- Phase 2: everything runs in parallel except TERM-B, which follows TERM-A. Engine-lane WPs (E1, BRIDGE) never overlap.
- Phase 3: everything runs in parallel.

## 4. Parity tracking

1. **`docs/agentville/parity-status.json`**, one entry per item from A1 to J6: `{status: todo|wip|done|waived, wp, evidence[], manual?, waiver?}`. `scripts/agentville/parity-report.ts` fails CI when an id is missing, when a `done` item lacks evidence, or when cited tests don't exist. It renders `docs/agentville/parity-status.md`.
2. **Tests carry `[parity:X#]` tags** in their names, and the report runs the tagged set. There are three kinds of evidence:
   - Engine items are proven by the upstream suite running under `test:engine` (unchanged code), plus a **proxy inventory test**: every `/api/*` route in `upstream/server/serve.mjs` is reachable through `/api/agentville/*`, and UI-only routes reject requests from unauthenticated or remote clients.
   - UI items are proven by Vitest browser tests and Playwright scenarios against a fixture engine. These are ports of Agentville's `e2e/*.spec.mjs`, mapped by id.
   - Bridge items are proven by Replay-provider scenarios (`vp run scenarios:prove`).
3. **Side-by-side screenshots.** `parity-shots.ts` starts one fixture engine, built with its classic UI, and captures legacy and fork views for each UI item. Shots go to CI artifacts and the sign-off PR, not into git.
4. **Manual checklist** for **[mac]** and real-account items (F1, F2, F6, F14–F16, F27, F29, B6, B13, I3, I8). The user runs it once in attach mode and once after cutover; the result is recorded in `manual`.

## 5. Risks and open questions

**Risks**

- **Claude internals drift.** This is unchanged from Agentville, and the engine stays the single place to fix it.
- **Upstream churn** of 300–500 commits a day. Mitigations: merge release tags weekly, keep the hotspot ledger, and keep `vendor-check` green.
- **Ownership misclassification.** If a T3 session isn't tagged, the engine could act on it: for example, resume a live SDK session in a terminal. Mitigations: the E1 guard and its tests, and refusing actions on any agent whose session the bridge reports as unknown-but-live.
- **Long T3 turns stay on the old account** until the turn ends. This matches today's background-job semantics.
- **Version skew** between the legacy and vendored engines on the shared data directory. Handled by the lock, the high-water mark and pinning the subtree at or after the legacy commit.
- **macOS permission prompts.** Automation permission prompts for Ghostty or Terminal reappear for the new app or binary. The keychain is reached through `security`, so it shouldn't prompt again.
- **Village GPU cost** inside T3's renderer. The perf gate is in VIL-A.

**Questions only you can answer**

1. **Engine changes and the live install.** E1 and BRIDGE engine changes would merge to Agentville `main`. Your `agentville-live` install updates itself from `main`, so that would also change the install you use daily. Is that OK, or should the fork pin a branch? If it pins a branch, attach mode has no T3 tagging until the changes merge.
2. **Classic village (C17).** May the fork drop the classic village and keep only engine v2? Classic would stay in legacy Agentville until it's retired.
3. **Updates (I10).** How should Agentville Code update: from your fork's git origin (pull, install, build, reinstall, as Agentville does now), or by manual rebuilds only?
4. **Remote access.** Agentville routes are local-only in v1, because the engine controls the keychain and the fleet. Do you want them over LAN, Tailscale or T3 Connect later?

### Critical files for implementation

- <agentville>/server/serve.mjs (createServer, routes, timers, upgrade handling; the E1 hooks)
- apps/server/src/device/DeviceHubProxy.ts (proxy and auth pattern for S1)
- apps/server/src/server.ts (the single layer registration, around lines 1019–1048)
- apps/server/src/orchestration-v2/ProviderSessionManager.ts (`releaseUnlessBusy` for account-switch release)
- <agentville>/node_modules/@matthxie/switchboard-city/host/village.js (createVillage, `fps`, `visible`, `release`; the village mount)
- apps/server/src/provider/ClaudeAuth.ts (sign-in/out guard)
- packages/shared/src/devHome.ts and apps/desktop/src/app/DesktopStatePaths.ts (data-dir move)

**Notes for the caller.**

- The plan relies on three facts I confirmed in the code:
  - Agentville's agent tools hard-default to port 5275.
  - T3's Claude adapter writes to the default `~/.claude` (`ClaudeAdapter.ts:1550`).
  - switchboard-city already supports an `fps` cap, a `visible()` gate and `release()`.
- Two things I did not confirm:
  - Whether Vite+'s installer puts a global Node shim on PATH. P0-1 verifies this.
  - Whether `i18n:check` requires every locale. P0-4 settles it.
- Because the engine-lane changes land in the repo your live Agentville updates from, consider a Keystone review of §1 and §1.6 before Phase 1 starts.
