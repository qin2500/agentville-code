# Agentville parity checklist (checkout at `d7788d7`)

Root: `<agentville checkout>`. Paths below are relative to it. `sc` = `node_modules/@matthxie/switchboard-city` (pinned v0.1.10).

Based on README and docs, `server/serve.mjs` in full, `main.js`, module header comments and test names. Many modules were read by header only, so check exact thresholds in code and tests. Nothing was run. I did not open any user config or secret.

Tags: S/M/L = porting size, **[mac]** = macOS-specific, **[API]** = no UI, **CC** = Claude Code CLI and `~/.claude` files.

**Porting risk (my inference):** Agentville observes and controls sessions started anywhere. It depends on undocumented Claude internals: job `state.json`, `~/.claude/sessions`, `claude respawn`, the local peer-message socket, the usage endpoint and `/limit-reset`. A GUI that only knows sessions it launched itself would miss most of sections A, B and F.

## A. Discovery and agent model (13)

1. Claude scan of interactive sessions, background jobs, subagents, teammates; bounded incremental reads. `server/claude-code.mjs`. CC. L
2. Codex scan of threads, rollouts, spawn edges; imported mirrors rest. `server/codex.mjs`. `~/.codex` SQLite. M
3. Buckets Stalled (error or attention), Waiting, Building, Resting, with ordered rules and 30 min / 24 h timeouts. `server/classify.mjs`, `waiting.mjs`; `docs/ARCHITECTURE.md`. M
4. "Needs a click": permission, question, plan or dialog, shown purple. CC. M
5. Boss/lead/sub/solo hierarchy inferred from `claude --bg` launches, jobs, subagent files, Codex edges. M
6. Manual overrides: name, role, parent (cycle refused), hide, important, colour. `server/overrides.mjs`. S
7. Same-name relaunched jobs collapse to one current; marks carry over. `server/copies.mjs`. S
8. Agents quiet over 10 days disappear unless live or Important. S
9. Changes chip (+/− lines, files versus merge base). `server/changes.mjs`. git. S
10. PR chips with state, checks, review; from CC's cache plus batched live polling every 2 min. `prstatus.mjs`, `prpoll.mjs`. `gh`. M
11. Oversized instruction/MEMORY.md chip per project. `server/instructions.mjs`. S
12. Error detail: API status, retrying, usage-limit stop, subagents killed by a limit. S
13. Privacy invariant: conversation text is never shown; only names, titles, statuses. S

## B. Launching, acting on agents, terminals (22)

1. **New agent** (`claude --bg`): project or folder, prompt, name, model, effort, permission mode (no bypass), worktree; exact-command preview, one-time token. `web/src/launch.js`, `server/actions.mjs`. CC. M
2. Native folder picker. `server/pick-folder.mjs`. osascript / Windows dialog. S
3. Stop job (`claude stop`). S
4. Fork (`--resume --fork-session --bg`). S
5. Switch a job to bypass permissions (backs up and rewrites respawn flags, respawns, verifies). `server/permmode.mjs`. CC internals. M
6. Open in external terminal (attach or resume; never a second process on a live session). `serve.mjs openCommand`, `terminal.mjs`. Ghostty 1.3+, Terminal.app, Linux terminals. M [mac paths]
7. Copy attach/resume command. S
8. Built-in terminal: server-owned PTY, one per agent, ticketed WebSocket, last few kept alive. `server/pty.mjs`, `web/src/term.js`. node-pty, xterm (WebGL). L
9. Server-side screen snapshot on reattach; reconnect after sleep; keys held briefly. `term-screen.mjs`. M
10. Auto-reattach when a job respawns. `term-reattach.js`, `/api/term/:id/job`. S
11. Terminal keys: copy, paste, find, clear, Shift+Enter newline, Shift+Esc close, Cmd/double-click links, mouse tracking. S
12. Splits: drag an agent onto the terminal, resize, Ghostty-style shortcuts. `mux-model.js`. M
13. Pop out one pane, or a whole split layout into Ghostty. `ghostty-layout.mjs`, `ghostty-window.applescript`. AppleScript. M [mac]
14. "+ Terminal" and "+ Claude" plain panes, linked to the agent that starts inside. `plain-term.mjs`, `plain-term.js`. M
15. Observer: side Claude (sonnet, read-only tools) reads an agent's transcript and may message it. `server/observers.mjs`, `tools/observe.mjs`. CC. M
16. Message one agent, with preview and delivery receipt. API exists at `/api/message/*`; I did not confirm a current UI entry point. `inbox.mjs`. Peer socket (refused on Windows). M
17. Message many (filters, up to 50, streamed results). `broadcast.mjs`, `web/src/broadcast.js`, `broadcast-match.js`. M
18. Fleet: prep for reboot or internet loss (commit, resume note), resume, continue errored. `fleet.mjs`, `web/src/fleet.js`. M
19. Restore after crash: boot-time detection, banner, respawn lost jobs, message crown agents. `restore.mjs`, `web/src/restore.js`. M
20. Agents start agents: `tools/agentville start/status`, depth and hourly caps, per-launch tokens, permission clamp, cwd limits. `agent-start.mjs`, `launches.mjs`. M
21. Nothing auto-starts at login. Automatic starts happen only through handoffs, gateway respawn and account-switch respawn (no separate item to build). S
22. Closing or ending: DELETE ends the PTY; quit and server close end all; idle end. S

## C. Village (18)

Key files: `web/src/village-engine.js`, `sc/{engine,render,host,worlds}`; classic `web/src/{village,world,iso,city-plan}.js`.

1. Isometric pixel village; project = neighbourhood or island, agents = villagers, subagents in lead's yard, PRs = buildings. Package can be reused as-is. M to host, L to rewrite
2. Stable layout persisted; nothing moves between visits. M
3. Villager statuses: badges, "!" bubbles, notice state, Important star, resting indoors. M
4. Click/select sync with list, right-click agent menu, double-click opens terminal, Alt shows all name tags. S
5. Camera: pan, zoom ladder, recentre, keyboard, remembered position; island fly-to. S
6. Day/night with light pools; ambient life (strollers, birds, cart, sails). `ambient.js`. M
7. Town growth tiers and per-project architecture style. `styles-pool.js`, `variety.js`. M
8. Projects history (PR buildings survive file cleanup). `server/projects.mjs`. S
9. Hide quiet projects with a "Show" note. `quiet.js`. S
10. City cap ("most homes in one city", default 40, retires oldest idle). S
11. Harbour: open PRs load ships, merged ones sail; tiers 1-7 by count; ship size by PR size; monorail. `server/dock.mjs`, `dock-art.js`, `sc`. L
12. Villagers carry crates to the pier. `dock-walk.js`. M
13. PR dock sheet (loading and sailed). `dock.js`. S
14. Labels and bubbles toggle (B). `bubbles.js`. S
15. Village-only "zen" mode. `zen.js`. S
16. Village peek column beside the full panel or terminal. `peek.js`. S
17. Engine v2 (default) versus classic (Settings → Advanced), `?engine=`. Decide whether to drop classic. L if kept
18. Worlds/mods: picker (base, fantasy, dusk, frost, cyberpunk), `tools/mod.mjs` new/check/shots, lint, `mods/`. Optional town sync across windows with conflict choice (`world-plan.mjs`, `plan-sync.js`). M

## D. Panel, views, navigation (15)

1. Team view: crowns first, then project teams and solos; "+N resting". `web/src/panel.js`. L
2. Tree org chart with pan, zoom, fold, narrow outline, virtualised. `tree.js`, `tree-model.js`. M
3. Models view: actual versus configured model, pool route, context, tokens. `models.js`, `server/models.mjs`. M
4. Panel modes full/docked/collapsed, resizable, remembered. S
5. Agent context menu (also ⋯, Shift+F10, long press). `ctxmenu.js`, `agentsheet.js`. M
6. **Important ★** (the "favourites"): never folded or hidden automatically, restored after a crash. `important.js`. S
7. Claude `/color` wash and colour swatches. S
8. Search agents, projects, PRs, plus conversation names including old ones. `/api/search`. M
9. Filters: project, harness, role, show hidden, compact rows; chips. S
10. Top-bar counters as filters; errors and click subsets. S
11. Hidden list with unhide and undo toast. S
12. Stable ordering, held while the user is engaged. `order.js`. S
13. Keyboard: `/`, Cmd+K, `\`, F, O, V, B, J/K, +/−/0, Esc; `#agent=` deep link. S
14. Offline, empty, loading and warnings states; 2 s / 15 s polling with backoff. S
15. Accessibility: live regions, ARIA, reduced motion. S

## E. Notifications and browser/artifacts (11)

1. Desktop notifications (needs click, needs input, finished, PR checks failing), each toggleable, deduped. `notify.js`. M
2. Chime on new stall. S
3. Title count and favicon dot. S
4. Agent-pushed notices: `POST /api/notify`, `tools/notify.mjs`, `agentville notify`; overrides row status until opened. `server/notify.mjs`. S
5. Toasts with actions (Undo, Details). S
6. In-app browser panel: tabs, address/search, resize, expand, collapse, open externally. `browser-panel.js`, `browser-model.js`. Electron webview. M
7. Live view of agents' own Chromium browsers with take-control. `agent-browsers.mjs`, `browser-relay.mjs`. `ps`, CDP (discovery off on Windows). L
8. Agents open a URL for the owner: `tools/browser.mjs`, `browser-open.mjs`. S
9. Terminal and page links route into the panel. S
10. Artifacts: local snapshots of published Claude artifacts, searchable list. `artifacts.mjs`, `web/src/artifacts.js`. CC transcripts. M
11. Sandboxed opaque-origin artifact viewer. S

## F. Accounts and usage (29)

Key files: `server/{account,accounts,account-seat,account-registry,autoswitch}.mjs`, `web/src/{account,acctmenu,acct-items}.js`.

1. Save several Claude logins; add via `claude auth login`, then restore the previous one. CC, KC **[mac]** (credentials file elsewhere). L
2. Keychain handling: via `security`, large items, locks, never loses rotated tokens or MCP logins. KC. M **[mac]**
3. Rename, remove, "Sign in again" (re-auth). S
4. Per-account 5 h, weekly and model-window usage, refresh of inactive tokens, 429 backoff. Anthropic API. M
5. "N of M up" tally, reset-proximity tint. `acct-count.js`, `reset-glow.js`. S
6. Manual switch: backups (10 kept), canary job, rollback, turn-boundary respawns, terminal sessions listed. M-L
7. Undo. S
8. **Pool** gateway: stash and restore `settings.json` env, strip `cc/` model aliases. Pool gateway. M
9. **Auto-switch** sampler (every minute): leaves at 99% or a projected fill within 5 min; target needs 20% room, soonest weekly reset within 36 h; fallbacks, cooldown, failure backoff, no 5 h wait for Claude. L
10. Rebalancing back to an earlier-expiring account; manual picks respected. M
11. Pool rules: last gap filler, leave only with 40% room. S
12. **Low priority** accounts (weighted down, 10% reserve). S
13. Per-account weekly reserve %. S
14. **Company seat**: same login in two orgs; last resort only, strict 90% and extra-usage rules, park on shutdown. M
15. **Quarantine** accounts and work-Wi-Fi marking via gateway MAC. `network.mjs`. `route`, `arp`. M **[mac]**
16. Free limit resets: show, "Use free reset…", spent automatically before the pool. `free-reset.mjs`, `limit-reset.mjs`. Hidden PTY running `/limit-reset`. M
17. Post-switch "continue" nudge and stale-login restart. M
18. Limit-resume safety net. `limit-resume.mjs`. S
19. Usage pause when all accounts are out, staggered resume, banner and toggle. `usage-pause.mjs`. M
20. Sub-limit: tell parents to resume killed subagents. `sub-limit.mjs`. S [API toggle]
21. Switch compaction of large idle jobs. `switch-compact.mjs`. External `recompact` binary. M [API toggle]
22. Token spend: top-bar rate, 1 h/5 h/24 h/7 d chart, breakdown. `spend.mjs`, `web/src/spend.js`. M
23. Run-out projection. `projection.mjs`. M
24. Pool-pressure GREEN/AMBER/RED for outside workers, `gate-roles.json`. S [API]
25. Acted-stops feed for an external watchdog. S [API]
26. Usage research log and `tools/usage-fit.mjs`. S
27. NordVPN off on pool, on otherwise, with Swift Accessibility helper and Settings section. `vpn.mjs`, `vpn-helper/main.swift`. NordVPN. M **[mac]**
28. Account/audit logs and drift detection. S
29. DNS self-heal (flush when Anthropic lookups stick), one-time sudoers setup. `dns-heal.mjs`, `tools/dns-heal-setup.sh`. M **[mac]**

## G. Providers and handoffs (9)

1. Provider adapter registry (Claude, Codex display-only, Gemini). `server/providers/`. M
2. Gemini/Antigravity runner: detached `agy` per turn, stream-json, modes. `server/gemini/runner.mjs`. `agy`. L
3. Gemini discovery, including hand-run sessions; violet sparkle. `gemini/scan.mjs`, `transcript.mjs`. M
4. Gemini account add/sign-in (one only) and quota detection (assumed 5 h). M
5. Gemini in Models view. S
6. Provider settings: default, order, handoff mode, min wait, agent-start limits. `providers-settings.js`. S
7. Exhaustion detection and fallback target. `provider-switch.mjs`. S
8. Handoff engine: note from transcript without a model call, start replacement, stop old, restart-safe, hand-back. `handoff*.mjs`. L
9. Handoff list: Undo, Retry, Dismiss, Approve, note link. `handoffs.js`. S

## H. Gateway: relay and mail (8)

Needs a separately configured gateway Claude home and an MCP sender.

1. Gateway terminal and config, separate HOME, Settings section. `gateway.mjs`, `gateway-settings.js`. M
2. Passive mailbox parsed from its transcript plus history poll. `gateway-mail.mjs`. M
3. Outbox with approve, hold, reject; sent by the server with no model. `gateway-send.mjs`. M
4. Auto-send after N seconds (default 15); secrets held. `auto-send.mjs`. S
5. Refuses "approved by owner" wording. `approval-note.mjs`. S
6. Haiku judge routes incoming mail (send/keep/reject), countdown, restarts target job. `gateway-route.mjs`, `helper.mjs`. M
7. Pop-ups, Messages button, notifications, agent picker (most-used first, "Show all"). `gateway-popup.js`, `gateway-picker.js`, `owner-talk.mjs`. M
8. Agent CLI `tools/gateway.mjs` (inbox, read, send, reply). S

## I. Desktop app, updates, install (14)

Key files: `desktop/{main,shell,build}.cjs|mjs`, `server/update.mjs`, `cli.mjs`.

1. Electron shell reuses or spawns the server; finds system Node; port and repo config. M
2. Offer restart if the server dies; Restart Server menu. S
3. macOS close hides (notifications continue); single instance; window bounds remembered. S [mac]
4. Menus: app, File (Show Server Log), Edit, View (reload, devtools, zoom, fullscreen), Window. S
5. Context menus for text, links and webview. S
6. Security: link routing, permission allowlist, locked-down webview, no preload. M
7. Loading page, start-up error dialogs, logs. S
8. `app:build --install` (ad-hoc signed mac app; Windows NSIS or unpacked, Start Menu), `Start.cmd`/`Stop.cmd`. M
9. Pixel app icon drawn in code. `tools/icon/`. S
10. Update check every 6 h, one prompt, "Update now" (pull, install, build, self-restart, exit 75). git, GitHub API. M
11. Open pages reload into a new build when idle. S
12. Windows support (`platform.mjs`, `AGENTVILLE_WINDOWS_ACTIONS`). M
13. Data dir and migration from `village-ai`. `datadir.mjs`. S
14. `setup.sh`, env-var configuration. S

There is no tray icon, global shortcut or launch-at-login.

## J. Skills, helper, security, tooling (6)

1. Bundled `/research` skill installed into `~/.claude/skills` without overwriting user edits. `server/skills.mjs`, `skills/research/`. CC. S
2. Optional Haiku helper (off by default), Settings toggle and call count. `helper.mjs`. S
3. Local-only API: loopback plus Host/Origin, UI-only header, confirm tokens, rate limits. `local-request.mjs`. M
4. Audit logs of ids and outcomes only. S
5. Test sandboxing: fake homes and binaries, `?mock` data, unit and Playwright suites. `test/`, `e2e/`, `e2e-app/`. L
6. Art and performance harnesses. `tools/artpass`, `tools/perf`. S

## Not parity items

- **Goals and errands:** none exist.
- **Tasks list and "For you" strip:** removed. `loops.mjs`, `/api/loops` and `loops-model.js` remain, with no UI use found.
- **Village community:** only documented as "coming soon". The package's `switchboard` adapter and `message-traffic` overlay are not used by the Agentville host as far as I saw.
- **Docs drift:** `AGENTS.md` still lists `tasks.mjs` and `task-names.mjs`; `docs/DESIGN.md` describes the old Status view and detail pane.

## Count per area

| Area                                 | Features |
| ------------------------------------ | -------- |
| A. Discovery and model               | 13       |
| B. Launch and terminals              | 22       |
| C. Village                           | 18       |
| D. Panel and views                   | 15       |
| E. Notifications, browser, artifacts | 11       |
| F. Accounts, usage, network          | 29       |
| G. Providers and handoffs            | 9        |
| H. Gateway                           | 8        |
| I. Desktop and install               | 14       |
| J. Skills, security, tooling         | 6        |
| **Total**                            | **145**  |
