# Keystone review of PLAN.md (2026-12-22)

**Verdict: APPROVE WITH CHANGES.** The architecture is the right one. Keeping the engine as a separate process behind an authenticated proxy is the boring, correct choice, and rewriting it as Effect services would be a mistake. The problem is the single-owner design in §1.6: it was built for a supervisor the live install doesn't use.

**The keystone:** exactly one long-lived engine owns the keychain, the respawns and port 5275, and everything else attaches to it. The idea holds, but the plan has the wrong picture of today's system:

- The live engine is not started by the Electron shell. It is a launchd agent: `~/Library/LaunchAgents/local.agentville.server.plist` (KeepAlive=true, RunAtLoad, ThrottleInterval 5, WorkingDirectory agentville-live). It is running now as a live pid on 127.0.0.1:5275.
- The Electron app (`desktop/main.cjs:110-129`) is only a client that reuses that server.
- So "cutover stops the legacy server": launchd brings it back within about 5 seconds, and it races the fork's `own` engine for the port. At login, RunAtLoad always wins, so `own` mode can never hold.

**Simplest design that works:** drop `own` mode. launchd is the only supervisor and the fork only ever attaches.

- Cutover means pointing the plist at the vendored engine (bootout, edit, bootstrap). Rollback means pointing it back.
- `AgentvilleEngine.restart` becomes `launchctl kickstart -k`.
- This removes the supervisor's spawn logic, most of the lock races, and the exit-75 handling.

**Required changes, most severe first**

1. Replace attach/own with the launchd-only design above. DESK owns the plist, and CUT gets its own acceptance test: a rehearsed rollback.
2. Ownership must not depend on the bridge being connected or on the session being live:
   - T3 unloads idle sessions after about 2 minutes (`ProviderSessionManager.ts:101-104`). Most T3 threads are therefore dead transcripts that the engine shows with `resume: claude --resume <sid>` (`claude-code.mjs:741`). "Refuse on unknown-but-live" misses all of them.
   - At login the engine starts before T3, so nothing is tagged.
   - Fix: E1 keeps a persisted owner registry in the data directory, keyed by native session id, and denies by default.
   - Put the guard on the primitives, not on routes: `inbox.mjs:61` `deliver`, the injected `deliverTo` used by usage-pause, limit-resume and sub-limit, and every `claude` spawn (actions, restore, terminals). New automatic nudgers keep being added, and a route-level guard will drift.
3. Until E1 is running on the live engine, T3 Claude threads must use a non-default `homePath` (or Replay only).
4. Fix E1's startup order. `cli.mjs:58` calls `createServer`, which starts timers, the updater and the skills install (`serve.mjs:1967-2040`) before `listen` (`cli.mjs:63`).
   - Take the lock, check the port and check the high-water mark before `createServer`.
   - Put the lock at a fixed per-user path, independent of `AGENTVILLE_DATA_DIR`. Two engines with different data directories still share one keychain.
   - A high-water refusal must not `exit` under KeepAlive, or it restarts every 5 seconds forever. Serve a refusal status instead.
   - A newer vendored engine's high-water mark will block rolling back to legacy unless legacy is updated first.
5. Proxy:
   - Use an allowlist (as `DeviceHubProxy.ts` does), not a `/*` wildcard, and fail the inventory test on any route that isn't classified.
   - Map routes to precise scopes: accounts and keychain to `providers:manage`, terminals to `terminal:operate`, settings to `settings:write`. Blanket `orchestration:operate` is too broad.
   - "Refuse remote" cannot use the socket peer address. Tailscale Serve and Cloudflare tunnels arrive as loopback (`auth/utils.ts:178-196`). Reuse that logic and also check the session's bootstrap method.
6. Drop or defer `AGENTVILLE_PROXY_SECRET`.
   - It breaks the classic page's UI-only calls: `web/src/account.js:418`, `main.js:220` and others send only `X-Agentville-UI: 1`. Those are exactly the fallback client's calls.
   - It adds nothing on the T3 path. Local agents already pass the Origin check, since `tools/agentville.mjs:54` sends `Origin: http://127.0.0.1:<port>`.
7. Account-switch release (§1.7):
   - `releaseUnlessBusy` (`:4160`, verified) works per `providerSessionId`. When the session is busy, it only reschedules the idle unload (`:4176`); it does not release at turn end.
   - Copy McpSignIn's `keepIf` handling of background tasks and live requests (`mcpApps/McpSignIn.ts:244-275`), and build the turn-end release explicitly.
   - F17's `thread.continue` must go through T3's own limit-recovery command path. Otherwise `UsageLimitRecoveryWorker` and the engine can both send "continue" to the same thread.
8. Phasing:
   - Answer your open question 1 before Phase 1, because attach-mode acceptance needs E1 on the live engine.
   - Move the persisted registry and the deliver/stop/continue routing from BRIDGE into E1; they are safety-critical.
   - Run E1 on the live install for about a week behind a flag before the fork depends on it. A lock bug under KeepAlive becomes a restart loop on your daily driver.

**Your specific questions**

- **Git subtree:** sound for tests and packaging. Read-only `--squash` with a vendor check is fine. But in attach mode, the engine that actually runs is the live checkout, not the subtree. So `@agentville/contracts` must decode leniently and gate on `apiVersion`/`features[]`. Don't assume the pinned version is the one running. The engine's self-updater is safely off inside the subtree, because it checks for its own `.git` (`update.mjs:137`). Still set `AGENTVILLE_UPDATE_CHECK=0` explicitly.
- **Claims checked:**
  - `ClaudeAdapter.ts:1550` only resolves the config directory, falling back to `~/.claude`. The writes come from the CLI that the SDK spawns. For default instances the claim holds in effect.
  - `releaseUnlessBusy` exists as cited, with the caveat in item 7.
  - The tools' default port of 5275 is confirmed (`tools/agentville.mjs:27`).
- **Mis-sized work:**
  - BRIDGE (3 days) is too small for two repos, the turn-end release and the ClaudeAuth guard.
  - DESK hides the launchd migration.
  - CUT has no work package and no acceptance test.

**What I could not verify, and what would change my mind**

- Whether Claude processes spawned by the SDK register in `~/.claude/sessions` and advertise `messagingSocketPath`. There are no T3 sessions on this Mac yet, and if they don't, peer delivery to T3 threads is less exposed. The live session files show only `kind:"bg"`.
- Whether transcript `entrypoint` would mark T3 sessions. Recent transcripts here all say `sdk-cli`, so it doesn't separate T3 from background jobs today. A distinct value would give a guard that needs no bridge.
- Whether an old Claude process, still on the previous account, writes a refreshed token back to the keychain after a switch. Background jobs already have this risk; T3 sessions would add more of it.
- If you need a fork that starts the engine itself with no launchd agent, for example for other users, `own` mode comes back. It would then need a real per-user lock taken before `createServer`.

Files:

- docs/agentville/PLAN.md
- ~/Library/LaunchAgents/local.agentville.server.plist
- <agentville>/server/cli.mjs
- <agentville>/server/serve.mjs
- <agentville>/server/inbox.mjs
- <agentville>/desktop/main.cjs
- apps/server/src/orchestration-v2/ProviderSessionManager.ts
- apps/server/src/mcpApps/McpSignIn.ts
- apps/server/src/auth/utils.ts
