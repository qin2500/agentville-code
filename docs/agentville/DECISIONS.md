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
- The desktop page is on another origin than the server, so `/api/agentville` and `/artifact-view` have their
  own CORS answer (`agentville/apiCors.ts`): GET, POST, PUT, PATCH and DELETE, for the desktop page
  and, in dev, the dev page. Every other origin gets no grant, `null` (artifact pages) included. The
  packaged app removes its page's Origin (`RemoteRequestHeaders.ts`), so a request without one gets
  that page's name, never `*`. The person-only header is never listed, and the proxy checks each
  request as before.
- An artifact is read signed in, never with a `wsTicket`: the page would know the ticket from its own
  address, and could read every other artifact with it.
- Never frame the engine's `frameUrl` (`/artifact-view/<id>/~<key>/…`). Its key lets the engine's own page do
  without a sign-in, because the engine has none. Here an artifact is opened by its `viewUrl` and the
  proxy checks the sign-in, with or without a key.

## SSH hosts: our own install only (2026-12-23)

On a machine it reaches over SSH, Agentville Code uses `~/.agentville-code` and `avcode`, never T3 Code's
`~/.t3`, `t3` command or servers. Upstream's launcher ran T3 Code's own program on T3 Code's data there.

- **Known limit:** the host needs an `avcode` of the app's exact version, installed by hand (DEV.md, "SSH
  hosts"). SSH connections that worked only because the host had T3 Code no longer do.
- **Lift it** when this fork publishes its own builds: set `AGENTVILLE_CODE_RELEASE_REPO` and the launcher
  downloads them into `~/.agentville-code/runtime`.
- An `ssh-launch` folder that an earlier build left in `~/.t3` stays there. We don't clean up in T3 Code's folder.
- **A server is ours only by its runtime record:** it must carry the app name and an owner that holds the
  home's lock, and name the process and the port. An answer on a port proves nothing, because T3 Code's server
  can take it first. A launch without such a record fails.
- **Known limit:** the app keeps using an open tunnel as long as anything answers through it. It doesn't yet
  check that the answer comes from the same environment, so if our server stops and another program takes its
  port, the app talks to that program until the tunnel closes. Comparing the environment ID follows later. **It
  has to be fixed before we support hosts that several people share**, where that program can be someone else's.
- **Not tested:** SSH to a macOS host. The checks ran against Linux, and against the launch script on macOS.

## Port 4773, not T3 Code's 3773 (2026-12-23)

The server, the desktop app and the SSH launcher prefer port **4773** and look upward from there
(`AGENTVILLE_CODE_DEFAULT_PORT`). Upstream prefers 3773. With the same default, whichever app started second
got another port than its saved addresses name, and could be mistaken for the other one. Addresses saved with the
old port, such as on paired phones, need the new one; the README's release notes say so. A port that a person
sets (`--port`, `T3CODE_PORT`) still wins. The dev runner keeps 13773 and 5733.

## Data folder: our own variable (2026-12-23)

`AGENTVILLE_CODE_HOME` chooses where the app, server, CLI and background service keep data; without it, that is
`~/.agentville-code`. `T3CODE_HOME` is T3 Code's and is never read. If only that one is set, the log says once that it is
ignored. The exception is an installed background service's own file, where `T3CODE_HOME` names the folder that T3 Code's
service, or an earlier build of ours, holds.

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

## Proposed: translate Agentville's own texts (2026-12-24)

AGENTS.md says to write them in English only and let the other languages fall back to it. In practice every branch
since then translates its new texts into all 11 catalogs. `i18n:check` compares only the keys, so it does not notice a
text left in English. For the owner to decide: change that rule to "translate into all 11 languages", or keep it.

## Deliberate differences from Agentville

- **"Show in village" always flies to the agent** (C4, 2026-12-23). In Agentville the resize that
  makes room for the village fits the whole island again, so from the full panel the camera stays
  on the island and never reaches the agent. That is a bug there, not something to match. Here the
  camera leaves after the new size is fitted, from every way in, and stops at 2x on the agent with
  its name tag, as it does from the docked panel. A later resize, and the first fit when nobody
  asked for an agent, work as in Agentville.
- **An older copy leads to the current one** (D5, 2026-12-24). A relaunched job leaves its old, stopped copy behind,
  hidden by the engine. Its menu names the current copy and starts with "Go to the current copy". If that one is hidden
  or no longer listed, the line says so and the entry is left out. "Switch account…" and "Switch to bypass
  permissions…" are not offered there: both could start the old session again beside the current one. "Open in
  terminal" stays, because it asks first. The list of hidden agents marks such a copy, because nobody hid it by hand.
- **The docked list cuts off no count** (2026-12-24). Agentville hides the counts that don't fit beside a heading or a
  folded team. Here they go to a second line. Its indents also grow with every level, so four levels down a list of
  320 px has no room left for one count. Here each level from the fourth on goes in only 9 px, and below 320 px each one
  from the second on. The first three levels are as in Agentville from 320 px up.
- **Every notice brings its agent into view** (C4, 2026-12-24). In Agentville a click on "needs a click" only selects the
  agent, while the other notices also take off a filter that hides it and scroll to it. Here all of them do, and so does
  the command palette, which Agentville doesn't have. And in the Tree a resting agent opens only the group it is in,
  where Agentville opens the resting solo agents along with it.

## When a village counts as in view (2026-12-24)

- `village/visibility.ts` watches with two thresholds, 0 and just above it. A village laid out before
  it has room, or right at the window's edge, is reported as touching with none of it in view, and
  with one threshold the browser says nothing more when it then comes into view.
- That is all it cures. A window that was hidden, covered or minimised while the page loaded was never
  a cause of an empty village: in a really hidden window it drew in 24 of 24 cases without this change
  as well as with it.
- The other way to an empty village, pictures that were asked for once and never came, ended with
  switchboard-city 0.1.14: they come in the same file as the village.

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
- When the countdown for an agent's message starts: the full time runs from the moment the agent asks,
  or from the last change of the seconds, the engine's start or the computer's last wake, if that came
  later (`autoAt` in the engine's `server/auto-send.mjs`). A message that was already older by then than
  the countdown and ten minutes more doesn't go out by itself.
- **Open, for the owner:** should it start only once the card has been seen? A hidden page asks for the
  whole list every 15 s, but every 3 s which messages wait, and fetches the list at once when one is new
  (`agentsStore.ts`). The notification then comes within about 6 s, since a hidden page's timers run on
  whole seconds; Chromium didn't slow them further in 13 minutes. A short countdown can still end before
  anyone could answer. Starting on sight needs a change in the engine: `autoAt` would also count from a
  "seen" time that the page reports. The page would report it in `GatewayHost`, where a new message
  arrives, once the card is drawn in a visible window.

## The Browser panel (2026-12-24)

- A page that can't load says so in the panel, with its address, what went wrong in plain words, "Try
  again" and "Open in your own browser". Agentville leaves the panel white. This works in the desktop
  app only: a browser doesn't tell a page why a frame stayed empty.
- One agent's pages share one tab, with Back between them; Agentville opens a tab for each. The tab
  is the person's as soon as they type an address into it or go into the page: a sign-in or a form
  they are filling in must not be replaced. The agent's next page gets a new tab then. The engine
  passes on the agent's name only, so two agents of the same name share a tab.
- While the keyboard is in the address field or in a page, what an agent opens gets its tab in the
  background. Agentville switches to it, and the rest of what is typed goes nowhere.
- The tabs outlast a visit to Settings or a chat, but their pages load again on the way back: what was
  typed into one is gone, and in the desktop app its Back and Forward too. Agentville keeps its pages, as
  it has no other page to go to. Here that would leave them running unseen, with their sound and memory,
  while somebody is in Settings or a chat.

## What still points at T3 Code (2026-12-23)

- **Reports are off.** Triage, agent feedback, bug report links and the star prompt act on T3 Code's public
  project with the person's own GitHub account, so no build has them. `AGENTVILLE_CODE_REPORT_REPO`
  (`agentvilleCodeIdentity.ts`) is `null`; giving it a repository of ours turns them on again.
- **No download is offered** while `AGENTVILLE_CODE_RELEASE_REPO` is `null`: no install command, no download
  page, no update track, and no lookup of the npm package `t3`, which is T3 Code's.
- **The names providers get are still T3 Code's.** Claude's entrypoint, Codex's client name, the ChatGPT
  consent hint and the ACP client info are one constant each in `agentvilleCodeIdentity.ts`. The owner decides
  whether they change: OpenAI fits Codex's model list to the name, so a new one may show fewer models.
- **The model list comes from T3 Code's repository** (`ModelManifest.ts`), about once an hour while the app
  is in use, or every five minutes while someone looks at the models. The request is a plain download from
  GitHub: no account, no name, and no data about the person or the app, only random trace IDs.
  - A file that is missing, too slow (10 s), invalid or older than ours changes nothing: the last good copy or
    the bundled list stays.
  - A valid file is trusted. It can add and hide models, change a provider's default model, and rate a
    provider version as unsupported (a warning) or broken (it doesn't start). It can't run code or change
    where requests go. The ratings are chosen by T3 Code's version number, so check them when ours
    moves away from upstream's.
  - Turning off "Provider update checks" stops the download. Our own copy would need someone to keep it
    current, so for now we use theirs.

## A notice is read where its agent is (2026-12-24)

A notice for the agent in whose terminal the keyboard is counts as read: the title and the row lose
it, and the row keeps its text while the terminal is open. Agentville leaves it until the agent is
opened again. A terminal that is only on screen, or in a window without the focus, doesn't count.

## Before anyone outside gets a build

- **Terms and liability.** The custom frontend window links to T3 Tools' terms of service and their limit of
  liability (`DesktopFrontendPages.ts`). Those terms don't cover this fork. We need our own text, or none,
  first.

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
- In the village it ends below the top bar, which has several rows in a narrow window, and the text
  scrolls while the buttons of the message stay at its lower edge. It doesn't get lower than 224 px:
  where the bar leaves less, it folds. The bar is not one of the things it moves away from, as it
  would then be folded all the time in a window of 800 px.
- Nobody sends what they can't see: "Approve and send" and "Send to agent" show while the first three
  lines of the message, or all of a shorter one, are in view. Otherwise their place is empty, for the
  keyboard and a screen reader too. They stay when a text that was in view is scrolled past, since
  the agent to choose and the note are below it. Hold, Keep and Reject are always there.
- The settings page is a dialog too, although it doesn't look like one, so the card folds there as
  well: Hold at once, everything else after Show. One rule for every dialog is easier to understand
  than an exception.

## What becomes of a waiting message (2026-12-24)

- The message with the soonest deadline is on top, in both kinds; one that waits for the person comes
  last. While the pointer or the keyboard is in the pop-up no card changes its place, a new one takes
  its place among them.
- A message that nobody decided on says once what became of it: sent, rejected or kept by itself, with
  the judge's reason, or not delivered. The toast stays until the window has been looked at for ten
  seconds, because nobody may be there. What a person decided, here or in another window, says
  nothing more. A failed send does, since its card is gone with the next answer.
- Up to three such toasts stand on their own. From the fourth on they are one, with the number sent,
  rejected and kept, and every message under "Show details". It stays until it is closed: no other
  page lists them, the settings show the last three outgoing ones only. A failure is always its own.
- Tab leads from "Messages" in the top bar into the pop-up, and from its end back to the bar. Escape
  folds the pop-up and keeps a note being written. In the review of a message to agents, Escape goes
  back to the text; before, it closed the dialog and the text was lost.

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

## A chat is called what the sidebar calls it (2026-12-24)

- Until somebody names a chat, its title is their first message. The bridge never sends that one to
  the engine; it sends a fixed name (`AGENTVILLE_CODE_UNNAMED_CHAT`), which the page never shows.
- The page finds the sidebar's title by the chat's id as each answer arrives (`village/chatNames.ts`),
  so the list, the village, the search, notices and Message agents all show it. A name given in the
  agent menu wins.
- The page doesn't hold idle subagents and older settled chats. Those keep the engine's name if
  somebody chose it, and are "New thread" if not.
- `snapshot.gateway` keeps the engine's names, because saving a route sends them back.

## Why the engine doesn't run (2026-12-24)

- The village, the list, the notice on other pages and the desktop app name the reason with one next step: another
  program has the port, another engine is running, or the data is from a newer version. The text comes from the engine's
  reason code, never from its own words. A code we don't know shows the plain "Can't reach the Agentville engine".
- An engine can't report that its port is taken, because it would report it on that port. The server's `_status` looks up
  who listens there (`process/portHolder.ts`): only while no engine answers, at most every 30 seconds, and only the
  program's name and process id, for a signed-in page on this computer. A command line can hold keys, so it is never read.
- The engine's lock says which process it is. So a busy or starting engine is never shown as another program.
- Nobody sees a reason in the first half minute, because the engine may still be starting.
- A program can hold a request without ever answering, and a browser opens only six connections to our server. Then not
  even `_status` gets through. So while a read is open our server asks every 5 seconds who has the port, and gives the
  read up once that is another program. An engine that is only slow gets its full time, and so does every write.
- Someone without an engine may use that port for something else. On other pages this reason shows only after an engine has
  answered once.
- The desktop app tells each reason once, and again only after the engine has run in between.
- After "Restart Engine" the app reloads the page. The page takes what it knew of the outage along, for half a minute at
  most, so the wait and the reason don't begin again. If a silent program still has the port three probes later, the app
  names it once, because the restart couldn't help.
- A test's engine that waits for its port fails at once, with the engine's words. Tests take ports from below the range
  that the system hands out by itself.
