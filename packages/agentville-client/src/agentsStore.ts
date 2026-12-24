/**
 * The one poller of `/api/agents`. It runs only while something is subscribed: every 2 s while the
 * document is visible, every 15 s while hidden, and at most 5 s after a failure. A hidden page with
 * a gateway also asks every 3 s which outgoing messages wait, and for the agents once one is new.
 * `subscribe` and `getState` fit React's `useSyncExternalStore`.
 */
// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- plain browser code, no Effect runtime.
import { AgentsSnapshot, GatewayOutbox } from "@t3tools/agentville-contracts";

import type { EngineClient } from "./client.ts";

export const AGENTS_VISIBLE_POLL_MS = 2_000;
export const AGENTS_HIDDEN_POLL_MS = 15_000;
/** The agents are megabytes, too much for every few seconds all night; the outbox is not. */
export const OUTBOX_HIDDEN_POLL_MS = 3_000;
/** The engine may answer with the agents it read before the message came, so ask again soon. */
const LATE_POLL_MS = 1_000;
const LATE_POLLS = 10;
/**
 * An outgoing message can be held only on the card that shows it, by default for 15 s. So the page
 * must be back soon after the engine, hidden or not. It is on this computer: a try costs nothing.
 */
export const AGENTS_MAX_BACKOFF_MS = 5_000;
/** A request older than this is dropped, so one hung response can't stop the polling. */
export const AGENTS_REQUEST_TIMEOUT_MS = 30_000;

export interface AgentsState {
  /** The last good snapshot; kept while later polls fail. */
  readonly snapshot: AgentsSnapshot | null;
  /** Why the latest poll failed, or null. */
  readonly error: unknown;
  /** Local time of the last good snapshot. */
  readonly updatedAt: number | null;
}

export interface PollVisibility {
  readonly isVisible: () => boolean;
  readonly subscribe: (onChange: () => void) => () => void;
}

export interface AgentsStore {
  readonly getState: () => AgentsState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Asks now instead of after the current wait, for someone who knows the engine is back. */
  readonly refresh: () => void;
}

export interface AgentsStoreOptions {
  readonly client: EngineClient;
  readonly visibility?: PollVisibility;
  /** Adds what the page knows to every answer before anyone reads it. */
  readonly complete?: (snapshot: AgentsSnapshot) => AgentsSnapshot;
}

/** `document.visibilityState`; always visible where there is no document. */
const documentVisibility: PollVisibility = {
  isVisible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
  subscribe: (onChange) => {
    if (typeof document === "undefined") return () => {};
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  },
};

export function createAgentsStore({
  client,
  visibility = documentVisibility,
  complete = (snapshot) => snapshot,
}: AgentsStoreOptions): AgentsStore {
  let state: AgentsState = { snapshot: null, error: null, updatedAt: null };
  const listeners = new Set<() => void>();
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | undefined;
  let stopWatching: (() => void) | undefined;
  let looking: AbortController | undefined;
  /** Waiting messages that the snapshot lacks, with how often it was asked for them. */
  let missing = new Map<string, number>();
  let late = false;

  const delay = () => {
    if (failures > 0)
      return Math.min(AGENTS_VISIBLE_POLL_MS * 2 ** failures, AGENTS_MAX_BACKOFF_MS);
    return visibility.isVisible() ? AGENTS_VISIBLE_POLL_MS : AGENTS_HIDDEN_POLL_MS;
  };

  const schedule = () => {
    clearTimeout(timer);
    const looks = failures === 0 && !visibility.isVisible() && state.snapshot?.gateway;
    timer = looks
      ? setTimeout(() => void look(), late ? LATE_POLL_MS : OUTBOX_HIDDEN_POLL_MS)
      : setTimeout(() => void poll(), delay());
  };

  /** Asks for the agents only when they are due or lack a message that waits to go out. */
  async function look(): Promise<void> {
    const { signal } = (looking = new AbortController());
    late = false;
    let answered = true;
    try {
      const { items } = await client.get("gateway/outbox", GatewayOutbox, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(AGENTS_HIDDEN_POLL_MS)]),
      });
      const shown = new Set(state.snapshot?.gateway?.outbox.map((item) => item.id));
      const lacks = items.filter((item) => item.status === "pending" && !shown.has(item.id));
      missing = new Map(lacks.map(({ id }) => [id, (missing.get(id) ?? 0) + 1]));
      late = [...missing.values()].some((polls) => polls <= LATE_POLLS);
    } catch {
      answered = false; // Then the next poll is soon enough.
    }
    if (signal.aborted) return;
    const due = (state.updatedAt ?? 0) + AGENTS_HIDDEN_POLL_MS - Date.now();
    if (late || due <= 0) void poll();
    else if (answered) schedule();
    else timer = setTimeout(() => void poll(), due);
  }

  async function poll(): Promise<void> {
    clearTimeout(timer);
    looking?.abort();
    const controller = new AbortController();
    inFlight = controller;
    const timeout = setTimeout(
      () => controller.abort(new Error("Engine request timed out")),
      AGENTS_REQUEST_TIMEOUT_MS,
    );
    let next: AgentsState;
    try {
      const snapshot = await client.get("agents", AgentsSnapshot, { signal: controller.signal });
      next = { snapshot: complete(snapshot), error: null, updatedAt: Date.now() };
    } catch (error) {
      next = { ...state, error };
    } finally {
      clearTimeout(timeout);
    }
    // Everyone unsubscribed while this was running (and maybe subscribed again): drop the answer.
    if (inFlight !== controller) return;
    inFlight = undefined;
    failures = next.error === null ? 0 : failures + 1;
    state = next;
    schedule();
    for (const listener of listeners) listener();
  }

  const onVisibilityChange = () => {
    // A running poll schedules the next one itself, using the new visibility.
    if (inFlight) return;
    if (visibility.isVisible()) void poll();
    else schedule();
  };

  const stop = () => {
    clearTimeout(timer);
    looking?.abort();
    const running = inFlight;
    inFlight = undefined;
    running?.abort();
    stopWatching?.();
    stopWatching = undefined;
    failures = 0;
  };

  return {
    getState: () => state,
    refresh: () => {
      if (listeners.size > 0 && !inFlight) void poll();
    },
    subscribe: (listener) => {
      // Wrapped so that the same function subscribed twice counts twice.
      const entry = () => listener();
      listeners.add(entry);
      if (listeners.size === 1) {
        stopWatching = visibility.subscribe(onVisibilityChange);
        void poll();
      }
      return () => {
        if (listeners.delete(entry) && listeners.size === 0) stop();
      };
    },
  };
}
