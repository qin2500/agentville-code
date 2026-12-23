/**
 * One engine terminal's connection, ported from Agentville's `web/src/term.js`. Keys typed while
 * disconnected are dropped, never queued: replayed blind after a reconnect they could approve
 * something nobody saw. Terminal content is never logged.
 */
import {
  TERM_MAX_COLS,
  TERM_MAX_ROWS,
  TERM_MIN_COLS,
  TERM_MIN_ROWS,
  TermServerFrame,
  type TermClientFrame,
} from "@t3tools/agentville-contracts";
import * as Schema from "effect/Schema";

import { nextReattachStep, POLL_MS, shouldAutoReattach } from "./reattach";
import type { OpenOutcome, TerminalSocket, TerminalTransport } from "./transport";

const HOLD_MS = 2000;
const START_TYPED_MS = 60_000;
const PONG_MS = 3000;
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 10_000] as const;
const MAX_HELD = 4096;
const WAIT_DELAY_MS = 150;
const SOCKET_OPEN = 1;

export interface TerminalGrid {
  readonly cols: number;
  readonly rows: number;
}

/** A size the engine accepts, as integers, or null: nothing below a usable minimum. */
function validGrid(cols: number, rows: number): TerminalGrid | null {
  const c = Math.round(cols);
  const r = Math.round(rows);
  return c >= TERM_MIN_COLS && c <= TERM_MAX_COLS && r >= TERM_MIN_ROWS && r <= TERM_MAX_ROWS
    ? { cols: c, rows: r }
    : null;
}

/** Where the session's output goes: the Ghostty surface, or a test double. */
export interface TerminalSink {
  /** Replace the screen with the engine's snapshot, drawn at the PTY's grid. */
  readonly reset: (data: string, grid: TerminalGrid) => void;
  readonly write: (data: string) => void;
}

export type TerminalStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "connecting" }
  | { readonly kind: "attached" }
  | { readonly kind: "reconnecting"; readonly restarting: boolean }
  /** A job's attach client ended because the job respawned; waiting for it to come back. */
  | { readonly kind: "respawning" }
  | { readonly kind: "ending"; readonly why: string }
  /** The process exited while attached (`why`: popout, idle, stop or null). Start again. */
  | {
      readonly kind: "exited";
      readonly code: number | null;
      readonly signal: string | null;
      readonly why: string | null;
    }
  /** It ended while the page was away. Start again. */
  | { readonly kind: "ended"; readonly why: string }
  /** It could not start. Try again. */
  | { readonly kind: "failed"; readonly error: string | null; readonly unreachable: boolean };

export type TerminalNotice =
  | { readonly kind: "reconnecting"; readonly restarting: boolean }
  | {
      readonly kind: "dropped";
      readonly reason: "reconnecting" | "respawning" | "popout" | "not-started";
    }
  | { readonly kind: "starting-again" };

export interface TerminalSessionState {
  readonly status: TerminalStatus;
  readonly notice: TerminalNotice | null;
  /** Attached and drawn: keys go straight to the PTY. */
  readonly live: boolean;
  /** Nothing to show yet (a quiet "Starting…" after a beat). */
  readonly waiting: boolean;
  /** `attach`, `resume`, `shell`, or null before the first attach. */
  readonly kind: string | null;
  /** The size the PTY has, as last sent or reported. */
  readonly pty: TerminalGrid | null;
}

/** Whether a status offers "Start again" / "Try again". */
export const canStartAgain = (status: TerminalStatus) =>
  status.kind === "exited" || status.kind === "ended" || status.kind === "failed";

export interface TerminalSessionOptions {
  readonly agentId: string;
  readonly transport: TerminalTransport;
  readonly now?: () => number;
}

type SessionEvent = "attached" | "output";

const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(TermServerFrame));

// The size the last measured terminal had: a new one starts at it, as the legacy view does.
let lastGrid: TerminalGrid | null = null;

const sessions = new Set<TerminalSession>();
let wakeInstalled = false;
function installWake() {
  if (wakeInstalled || typeof window === "undefined") return;
  wakeInstalled = true;
  const wakeAll = () => {
    for (const session of sessions) session.wake();
  };
  window.addEventListener("online", wakeAll);
  window.addEventListener("focus", wakeAll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") wakeAll();
  });
}

export class TerminalSession {
  readonly agentId: string;
  private readonly transport: TerminalTransport;
  private readonly now: () => number;
  private sink: TerminalSink | null = null;
  private state: TerminalSessionState = {
    status: { kind: "idle" },
    notice: null,
    live: false,
    waiting: false,
    kind: null,
    pty: null,
  };
  private readonly listeners = new Set<() => void>();
  private readonly events = new Map<SessionEvent, Set<() => void>>();

  private ws: TerminalSocket | null = null;
  private decoder: TextDecoder | null = null;
  private snapshotPending = false;
  private busy = false;
  private disposed = false;
  private exited = false;
  private endedWhy: string | null = null;
  private restarting = false;
  private respawning = false;
  private restarts: number[] = [];
  private tries = 0;
  private boot: string | null = null;
  private visible = false;
  private local: TerminalGrid | null = null;
  private repaintOwed = false;
  private held: { data: string; at: number } | null = null;
  private startTyped: { data: string; at: number } | null = null;
  private autoStarting = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setTimeout> | null = null;
  private respawnTimer: ReturnType<typeof setTimeout> | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private heldTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: TerminalSessionOptions) {
    this.agentId = options.agentId;
    this.transport = options.transport;
    this.now = options.now ?? Date.now;
    sessions.add(this);
    installWake();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): TerminalSessionState => this.state;

  /** `attached`: a (re-)attach just finished; `output`: live output arrived. */
  on(event: SessionEvent, listener: () => void): () => void {
    let set = this.events.get(event);
    if (!set) this.events.set(event, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  }

  private emit(event: SessionEvent) {
    for (const listener of this.events.get(event) ?? []) listener();
  }

  private update(patch: Partial<TerminalSessionState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private setStatus(status: TerminalStatus) {
    this.update({ status });
  }

  private setNotice(notice: TerminalNotice | null) {
    this.update({ notice });
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Ended for good on this page (exited, ended, failed): opening it again starts it afresh. */
  get isOver(): boolean {
    return this.exited || this.state.status.kind === "failed";
  }

  bindSink(sink: TerminalSink | null): void {
    this.sink = sink;
  }

  /** Shown on screen or not. Only a shown terminal's size reaches the PTY. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) this.sendSize();
  }

  /** The surface measured `cols` × `rows`. Sizes below the engine's minimum are never sent. */
  setSize(cols: number, rows: number): void {
    const grid = validGrid(cols, rows);
    if (!grid) return;
    this.local = {
      cols: Math.min(grid.cols, TERM_MAX_COLS),
      rows: Math.min(grid.rows, TERM_MAX_ROWS),
    };
    if (this.visible) lastGrid = this.local;
    this.sendSize();
  }

  /** Have the app redraw at our size (SIGWINCH), now or once it can be sent. */
  repaint(): void {
    this.repaintOwed = true;
    this.sendSize();
  }

  private sendSize() {
    const grid = this.local;
    if (!grid || !this.visible || !this.state.live || this.ws?.readyState !== SOCKET_OPEN) return;
    const pty = this.state.pty;
    if (pty && grid.cols === pty.cols && grid.rows === pty.rows && !this.repaintOwed) return;
    const repaint = this.repaintOwed;
    this.repaintOwed = false;
    this.sendFrame({ type: "resize", ...grid, ...(repaint && { repaint: true }) });
    this.update({ pty: grid });
  }

  private sendFrame(frame: TermClientFrame): boolean {
    if (this.ws?.readyState !== SOCKET_OPEN) return false;
    try {
      this.ws.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  private sendInput(data: string): boolean {
    return this.state.live && this.sendFrame({ type: "input", data });
  }

  /** Typed input (the surface's onData). */
  input(data: string): void {
    if (this.disposed) return;
    if (this.autoStarting) return this.autoStart(data);
    if (this.sendInput(data)) {
      if (this.state.notice?.kind === "dropped") this.setNotice(null);
      return;
    }
    if (this.exited && this.endedWhy !== "popout") return this.autoStart(data);
    // An open socket that is still attaching (the snapshot is on its way): hold the keys a moment.
    if (!this.exited && this.ws?.readyState === SOCKET_OPEN) return this.hold(data);
    this.dropped();
  }

  /** Mouse reports in a legacy encoding, and the terminal's answers to queries: only while live. */
  passthrough(data: string): void {
    this.sendInput(data);
  }

  /** Start, or re-attach when the session already runs. "Start again" and "Try again" call this. */
  start(): Promise<void> {
    if (!this.state.live && this.state.status.kind === "idle") this.waiting(true);
    return this.connect({ auto: false });
  }

  private async connect({ auto }: { auto: boolean }): Promise<void> {
    if (this.disposed || this.busy) return;
    this.clearRetry();
    this.dropSocket();
    this.busy = true;
    this.clearTimer("respawnTimer");
    this.respawning = false;
    if (!auto) {
      this.exited = false;
      this.endedWhy = null;
      this.restarting = false;
      this.tries = 0;
      this.boot = null;
      if (!this.autoStarting) this.setNotice(null);
    }
    this.setStatus(
      auto ? { kind: "reconnecting", restarting: this.restarting } : { kind: "connecting" },
    );
    const size = this.local ?? lastGrid ?? { cols: 100, rows: 30 };
    let outcome: OpenOutcome;
    try {
      outcome = await this.transport.open(
        this.agentId,
        auto && this.boot ? { reattach: this.boot, ...size } : size,
      );
    } catch {
      outcome = { _tag: "Unreachable" };
    }
    this.busy = false;
    if (this.disposed) return;
    if (outcome._tag !== "Opened") {
      if (auto && outcome._tag === "Ended") return this.ended(outcome.why);
      const transient =
        outcome._tag === "Unreachable" ||
        (outcome._tag === "Refused" &&
          (outcome.status >= 500 || outcome.status === 409 || outcome.status === 429));
      if (auto && transient) return this.retry();
      this.setNotice(null);
      this.waiting(false);
      this.setStatus({
        kind: "failed",
        error: outcome._tag === "Refused" ? outcome.error : null,
        unreachable: outcome._tag === "Unreachable",
      });
      return;
    }
    this.boot = outcome.result.boot || this.boot;
    this.update({ kind: outcome.result.kind || this.state.kind });
    let ws: TerminalSocket;
    try {
      ws = await this.transport.connect(outcome.result.ticket);
    } catch {
      if (!this.disposed) this.retry();
      return;
    }
    if (this.disposed) {
      ws.close(1000);
      return;
    }
    this.ws = ws;
    this.decoder = new TextDecoder();
    let attached = false;
    ws.onmessage = (event) => {
      if (this.disposed || this.ws !== ws) return;
      if (typeof event.data !== "string") {
        this.onBytes(event.data as ArrayBuffer);
        return;
      }
      const frame = decodeFrame(event.data);
      if (frame._tag === "None") return;
      const message = frame.value;
      if (message.type === "attached") {
        attached = true;
        this.onAttached(message.cols, message.rows);
      } else if (message.type === "pong") {
        this.clearTimer("pingTimer");
      } else if (message.type === "ending") {
        if (message.why === "server-restart") {
          this.restarting = true;
          this.setStatus({ kind: "reconnecting", restarting: true });
        } else {
          this.setStatus({ kind: "ending", why: message.why });
        }
      } else {
        this.onExit(message.code, message.signal, message.why);
      }
    };
    ws.onclose = (event) => {
      if (this.disposed || this.ws !== ws) return;
      this.ws = null;
      this.update({ live: false });
      this.snapshotPending = false;
      if (this.held) {
        this.dropHeld();
        if (!this.exited) this.setNotice({ kind: "dropped", reason: "reconnecting" });
      }
      this.clearTimer("pingTimer");
      if (this.exited) return;
      if (event.code === 1012) this.restarting = true;
      // Closed as "exited" without the exit message: ended, and never restarted for it.
      if (attached && event.code === 1000 && event.reason === "exited") return this.ended("exit");
      if (attached) this.reconnectSoon();
      else this.retry(); // refused before attaching: back off
    };
    ws.onerror = () => {};
  }

  private onAttached(cols: number, rows: number) {
    this.snapshotPending = true;
    this.repaintOwed = true;
    this.tries = 0;
    this.restarting = false;
    const pty = validGrid(cols, rows);
    this.update({ status: { kind: "attached" }, notice: null, pty });
  }

  private onBytes(data: ArrayBuffer) {
    const text = this.decoder?.decode(new Uint8Array(data), { stream: true }) ?? "";
    if (!this.snapshotPending) {
      this.sink?.write(text);
      this.emit("output");
      return;
    }
    // The snapshot: the screen as it is now, at the PTY's size, replacing what was there.
    this.snapshotPending = false;
    this.sink?.reset(text, this.state.pty ?? this.local ?? { cols: 100, rows: 30 });
    this.waiting(false);
    this.update({ live: true });
    this.flushHeld();
    this.sendSize(); // our real size, and a SIGWINCH so a TUI redraws at it
    this.sendStarted();
    this.emit("attached");
  }

  private onExit(code: number | null, signal: string | null, why: string | null) {
    if (why === "shutdown") {
      this.restarting = true; // the server going down, not the process
      return;
    }
    this.exited = true;
    this.endedWhy = why;
    this.update({ live: false, notice: null });
    if (
      shouldAutoReattach({
        kind: this.state.kind,
        code,
        signal,
        why,
        restarts: this.restarts,
        now: this.now(),
      })
    ) {
      this.respawnWait();
      return;
    }
    this.setStatus({ kind: "exited", code, signal, why });
  }

  /** Forget a socket without waiting for it to close (a dead one can take minutes to say so). */
  private dropSocket() {
    this.clearTimer("pingTimer");
    this.snapshotPending = false;
    this.dropHeld();
    if (this.state.live) this.update({ live: false });
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    ws.onmessage = null;
    ws.onclose = null;
    try {
      ws.close(1000);
    } catch {
      // already closed
    }
  }

  /** The job's attach client exited cleanly: poll until the job is live again, then attach. */
  private respawnWait() {
    this.restarts = [...this.restarts, this.now()];
    this.respawning = true;
    this.waiting(false);
    this.setStatus({ kind: "respawning" });
    const startedAt = this.now();
    const poll = async () => {
      this.respawnTimer = null;
      if (this.disposed || !this.respawning) return;
      let state = "pending";
      try {
        state = await this.transport.jobState(this.agentId, startedAt);
      } catch {
        // the server is restarting: keep waiting
      }
      if (this.disposed || !this.respawning) return;
      const step = nextReattachStep({ state, startedAt, now: this.now() });
      if (step === "start") {
        void this.connect({ auto: false });
        return;
      }
      if (step === "giveup") {
        this.respawning = false;
        this.setStatus({ kind: "exited", code: 0, signal: null, why: null });
        return;
      }
      this.respawnTimer = setTimeout(poll, POLL_MS);
    };
    this.respawnTimer = setTimeout(poll, POLL_MS);
  }

  /** The session ended while the page was away: say why, and leave it to "Start again". */
  private ended(why: string) {
    this.exited = true;
    this.endedWhy = why;
    this.waiting(false);
    this.update({ live: false, notice: null, status: { kind: "ended", why } });
  }

  /** The first reconnect goes out at once; failures back off 0.5 s, 1 s, 2 s … up to 10 s. */
  private reconnectSoon() {
    if (this.disposed || this.exited) return;
    this.setStatus({ kind: "reconnecting", restarting: this.restarting });
    if (!this.state.notice) this.setNotice({ kind: "reconnecting", restarting: this.restarting });
    void this.connect({ auto: true });
  }

  private retry() {
    if (this.disposed || this.exited) return;
    const ms = BACKOFF_MS[Math.min(this.tries++, BACKOFF_MS.length - 1)]!;
    this.setStatus({ kind: "reconnecting", restarting: this.restarting });
    if (!this.state.notice) this.setNotice({ kind: "reconnecting", restarting: this.restarting });
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect({ auto: true });
    }, ms);
  }

  /** Back from sleep, offline or another app: reconnect now if dropped, or check an open socket. */
  wake(): void {
    if (this.disposed || this.exited || this.busy) return;
    if (!this.ws) {
      if (this.retryTimer) {
        this.tries = 0;
        void this.connect({ auto: true });
      }
      return;
    }
    if (this.ws.readyState !== SOCKET_OPEN || this.pingTimer) return;
    // A socket can look open after sleep yet be dead: no pong in PONG_MS and it is replaced.
    this.sendFrame({ type: "ping" });
    this.pingTimer = setTimeout(() => {
      this.pingTimer = null;
      if (!this.disposed && this.ws) {
        this.dropSocket();
        this.reconnectSoon();
      }
    }, PONG_MS);
  }

  /** A key while there is no socket: it is not sent; say so and reconnect now. */
  private dropped() {
    if (this.respawning) {
      this.setNotice({ kind: "dropped", reason: "respawning" });
      return;
    }
    if (this.exited) {
      // Only a session popped out to another terminal gets here; typing starts any other again.
      this.setNotice({ kind: "dropped", reason: "popout" });
      return;
    }
    this.setNotice({ kind: "dropped", reason: "reconnecting" });
    if (!this.busy && !this.ws) {
      this.tries = 0;
      void this.connect({ auto: true });
    }
  }

  /** Typing into an ended session starts it again; what was typed is sent once it is live. */
  private autoStart(data: string) {
    this.startTyped ??= { data: "", at: this.now() };
    if (this.startTyped.data.length < MAX_HELD) this.startTyped.data += data;
    if (this.autoStarting) return;
    this.autoStarting = true;
    this.setNotice({ kind: "starting-again" });
    void this.connect({ auto: false }).finally(() => {
      if (this.ws || this.disposed) return; // connecting: sendStarted runs once it is live
      this.autoStarting = false;
      this.startTyped = null; // it could not start: nothing is sent
      this.setNotice({ kind: "dropped", reason: "not-started" });
    });
  }

  private sendStarted() {
    const typed = this.startTyped;
    this.autoStarting = false;
    this.startTyped = null;
    if (!typed) return;
    if (this.state.notice && this.state.notice.kind !== "dropped") this.setNotice(null);
    if (this.now() - typed.at <= START_TYPED_MS) this.sendInput(typed.data);
  }

  private hold(data: string) {
    if (!this.held) {
      this.held = { data: "", at: this.now() };
      this.heldTimer = setTimeout(() => this.expireHeld(), HOLD_MS);
    }
    if (this.held.data.length < MAX_HELD) this.held.data += data;
  }

  private dropHeld() {
    this.held = null;
    this.clearTimer("heldTimer");
  }

  private expireHeld() {
    this.heldTimer = null;
    if (!this.held || this.disposed) return;
    this.held = null; // never live within the window: not sent, and said so
    this.dropped();
  }

  private flushHeld() {
    if (this.state.notice?.kind === "dropped") this.setNotice(null);
    const held = this.held;
    this.dropHeld();
    if (held && this.now() - held.at <= HOLD_MS) this.sendInput(held.data);
  }

  private waiting(on: boolean) {
    this.clearTimer("waitTimer");
    if (!on) {
      if (this.state.waiting) this.update({ waiting: false });
      return;
    }
    this.waitTimer = setTimeout(() => {
      this.waitTimer = null;
      if (!this.state.live && !this.disposed) this.update({ waiting: true });
    }, WAIT_DELAY_MS);
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private clearTimer(name: "pingTimer" | "respawnTimer" | "waitTimer" | "heldTimer") {
    const timer = this[name];
    if (timer) clearTimeout(timer);
    this[name] = null;
  }

  /** End the PTY on the engine (Stop). The session shows how it ended once the engine says so. */
  stop(): ReturnType<TerminalTransport["stop"]> {
    return this.transport.stop(this.agentId);
  }

  /** Close the socket and forget the session; the PTY keeps running on the engine. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.respawning = false;
    this.clearRetry();
    for (const name of ["pingTimer", "respawnTimer", "waitTimer", "heldTimer"] as const) {
      this.clearTimer(name);
    }
    this.dropSocket();
    sessions.delete(this);
    this.listeners.clear();
    this.events.clear();
  }
}
