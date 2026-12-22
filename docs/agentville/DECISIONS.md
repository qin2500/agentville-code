# Decisions (2026-12-22)

These amend PLAN.md. Where they disagree, this file wins.

## Owner decisions

1. Toolchain: install Vite+ per user (it brings Node 26.15.1 and pnpm 12.26.0); the system Node stays as it is.
2. Engine changes (E1, bridge routing) land on Agentville `main`, guarded so they do nothing unless Agentville Code
   is connected.
3. Agentville Code ships the engine-v2 village only; the classic renderer (C17) is waived here.
4. Updates (I10): like Agentville. Check this fork's origin every 6 hours and offer "Update now".
5. Remote access: Agentville routes are local-only in v1 (default, revisit later).
6. Surfaces: web and desktop (macOS first, Windows in Phase 4); mobile is out of scope.

## Keystone changes adopted (KEYSTONE-REVIEW.md)

1. No `own` mode. launchd (`local.agentville.server`) is the only engine supervisor and Agentville Code always
   attaches. Cutover and rollback point the plist at the vendored or legacy engine. CUT is its own work package,
   with a rehearsed rollback as acceptance. Restart is `launchctl kickstart -k`.
2. Ownership is a persisted registry in the engine, keyed by native session id, and denies by default. The guard sits
   on the primitives (inbox `deliver`, the injected `deliverTo` used by every nudger, every `claude` spawn), not on
   routes. The registry and the deliver/stop/continue routing move from BRIDGE into E1.
3. Until E1 runs on the live engine, dev T3 Claude threads use a non-default `homePath` (or the Replay provider).
4. E1 takes the lock, port check and high-water check before `createServer`. The lock lives at a fixed per-user path.
   A refusal serves a status instead of exiting (KeepAlive would loop).
5. Proxy: an explicit allowlist with per-route scopes (accounts → providers:manage, terminals → terminal:operate,
   settings → settings:write). Remote refusal reuses `auth/utils.ts` loopback logic plus the session's bootstrap
   method.
6. No `AGENTVILLE_PROXY_SECRET` in v1. Set `AGENTVILLE_UPDATE_CHECK=0` for the vendored engine.
7. Account-switch release: build the turn-end release explicitly (follow `McpSignIn.ts` `keepIf`). F17 continue goes
   through T3's own limit-recovery path.
8. E1 runs on the live install for about a week behind a flag before Phase 1 depends on it. BRIDGE is resized, and
   DESK no longer owns the launchd migration (CUT does).

## Security model (engine proxy, v1)

- `X-Agentville-UI: 1` only stops cross-site browser requests to the engine: a page on another
  origin cannot set it. Any local process can send it, so it does not tell agents from humans.
- The proxy adds it only for routes that opt in with `ui: true` and a comment saying which engine
  check needs it. It checks Origin itself on writes and sockets, because it replaces Origin with
  the engine's own.
- In v1, what stops agents from acting on sessions that are not theirs is the engine's ownership
  registry (Keystone change 2), not this header and not the proxy.
