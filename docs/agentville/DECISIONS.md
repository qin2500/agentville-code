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

## Proposed: engine terminal renderer (TERM-A spike, 2026-12-22)

Proposal, for the owner to accept. PLAN 1.8 asked whether T3's Ghostty surface can draw the engine's
terminals; if not, `@xterm/xterm` with Agentville's key handling.

- **Decision: Ghostty.** `GhosttyTerminalSurface` takes plain callbacks (`onData`, `onResize`,
  `beforeKey`, `onLinkActivate`) and needs no thread-terminal state; T3's own provider sign-in
  terminal already drives it that way. `apps/web/src/agentville/terminal/` feeds it from the
  engine's ticketed socket. No new dependency; xterm would add `@xterm/xterm` and four addons.
- **Latency** (headless Chromium, same payloads, machine under load): a 3,000-line snapshot
  drew in 24 ms (xterm DOM renderer 28 ms); 2 MB of output in 16 KB chunks in 35 ms (xterm
  40 ms); a key to its painted echo in one frame for both (median 16.7 ms vs 16.6 ms). Loading the
  WASM and fonts costs about 0.5 s once per page.
- **Reattach:** the engine's snapshot is drawn at the PTY's grid (`setSharedGrid`), with
  `resetAndWrite`, then reflowed to the pane and repainted (SIGWINCH), as legacy did with xterm.
- **Keys:** Shift+Esc, Shift+Enter (ESC CR), find and clear go through `beforeKey`; copy, paste
  (bracketed), selection and mouse tracking are the surface's own. Links open on a double-click
  or ⌘/Ctrl-click, as in legacy. Differences: on Windows and Linux, Ctrl+C with a selection
  copies (T3's rule) where legacy sent an interrupt; there is no "↓ Latest" button (the surface
  has its own scrollbar); and legacy's opt-in WebGL renderer has no counterpart (Canvas 2D only).

## Deliberate differences from Agentville

- **"Show in village" always flies to the agent** (C4, 2026-12-23). In Agentville the resize that
  makes room for the village fits the whole island again, so from the full panel the camera stays
  on the island and never reaches the agent. That is a bug there, not something to match. Here the
  camera leaves after the new size is fitted, from every way in, and stops at 2x on the agent with
  its name tag, as it does from the docked panel. A later resize, and the first fit when nobody
  asked for an agent, work as in Agentville.

## Messages reach the person on every page (2026-12-23)

- `AgentvilleHost` stands beside the router's pages in `AppRoot`. It draws the gateway's pop-up once
  and raises its notifications on every page a signed-in person can open. The village's top bar only
  has the button. Whatever must reach the person anywhere belongs there, not in a top bar control.
- `TopLayer` keeps the pop-up usable over dialogs, in full screen and in a thread's own window. A
  message that arrives over a full-screen video ends full screen, because nothing can be drawn on it.
- With several browser windows each one shows the card, since any of them may be the one in use. The
  notification comes once, and a decision in one window clears the card in the others.
- `EngineNotices` does the same for what else the top bar tells: an automatic account switch and the
  account notice, once each, and, away from the village, a notice that stays while the engine is
  gone, agents are paused or were lost in a restart, or accounts can't be switched.
- The first answer a window gets may already hold a message. That window then can't tell whether it is
  news, so it shows the card, notifies nobody and marks nothing: a window that was there before the
  message raises the notification.
- **Open, for the owner:** the engine starts the countdown when the agent asks, not when the card
  has been seen. A hidden page asks every 15 s (`agentsStore.ts`), and Chromium slows it further
  after five minutes, so a short countdown can end before anyone could answer. A countdown that
  starts on sight needs a change in the engine: `autoAt` in `server/auto-send.mjs` counts from
  `createdAt`, and would count from a new "seen" time that the page reports. The page would report it
  in `GatewayHost`, where a new message arrives, once the card is drawn in a visible window.

## The message card keeps clear of dialogs (2026-12-24)

- It draws over dialogs, and at the app's start size "Approve and send" lay on the right part of
  "Switch to …". So it takes the first corner where it covers no button or field of an open dialog:
  lower right, lower left, upper right, upper left (`gateway/corners.ts`). A control further down a
  list counts too, wherever scrolling can bring it.
- With no such corner it folds: per message the title, the subject, two lines of text and the
  countdown, with Hold, and one Show for all of them. It is 192 px wide then, which fits beside a
  dialog in a window of 900 px, and its buttons are on the side of the window's edge. Where even that
  covers something, it takes the corner that covers least, and no button of it lies over a control as
  long as there is such a corner.
- It moves when a dialog opens or closes or the window changes size. When the content of a dialog or
  the card changes, it moves only if it covers a control now.
- It never moves under the pointer, while a key is held down on it or while somebody types in it. A
  move leaves the focus alone, and its buttons count as new, so the half second below applies.
- Show opens all of it, whatever that covers, until a dialog opens or closes.
- The settings page is a dialog too, although it doesn't look like one, so the card folds there as
  well: Hold at once, everything else after Show. One rule for every dialog is easier to understand
  than an exception.

## A click only counts on the button it was meant for (2026-12-24)

- A button that sends, decides, restarts, stops or removes something is wrapped in `Deliberate`
  (`deliberate.tsx`). It exists because the next message slides up under the pointer when the first
  one goes, and "Send" comes up exactly where "Review" was: one slow double click sent two messages.
- A pointer click counts once the button has been under it for half a second. The second click of a
  double click never counts on another button, and on the same one the two act once. The keyboard
  works as ever, but a key held down acts once.
- Nothing shows while a click doesn't count: no flicker and no disabled look.
- A button that must work the moment it shows gets `atOnce`: Hold, because a countdown may be about to
  run out, and the agent menu. There only the double-click rule holds.
- A new button of that kind needs the wrapper too. One that only opens a review doesn't.
