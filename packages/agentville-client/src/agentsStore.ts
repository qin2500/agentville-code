/**
 * The one poller of `/api/agents`. It runs only while something is subscribed: every 2 s while the
 * document is visible, every 15 s while hidden, and at most 5 s after a failure.
 * `subscribe` and `getState` fit React's `useSyncExternalStore`.
 */
// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- plain browser code, no Effect runtime.
import { AgentsSnapshot } from "@t3tools/agentville-contracts";

import type { EngineClient } from "./client.ts";

export const AGENTS_VISIBLE_POLL_MS = 2_000;
export const AGENTS_HIDDEN_POLL_MS = 15_000;
/**
 * An outgoing message can be held only on the card that shows it, by default for 15 s. So the page
 * must be back soon after the engine, hidden or not. It is on this computer: a try costs nothing.
 */
export const AGENTS_MAX_BACKOFF_MS = 5_000;
/** A request older than this is dropped, so one hung response can't stop the polling. */
export const AGENTS_REQUEST_TIMEOUT_MS = 30_000;
/** After this long without an answer, we ask whether one can still come. */
export const AGENTS_SLOW_MS = 5_000;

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
  /**
   * Whether another program took the request. It may hold it until the timeout, so then the request
   * is given up at once. An engine that is only slow gets its full time.
   */
  readonly takenByAnother?: (signal: AbortSignal) => Promise<boolean>;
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
  takenByAnother,
}: AgentsStoreOptions): AgentsStore {
  let state: AgentsState = { snapshot: null, error: null, updatedAt: null };
  const listeners = new Set<() => void>();
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | undefined;
  let stopWatching: (() => void) | undefined;

  const delay = () => {
    if (failures > 0)
      return Math.min(AGENTS_VISIBLE_POLL_MS * 2 ** failures, AGENTS_MAX_BACKOFF_MS);
    return visibility.isVisible() ? AGENTS_VISIBLE_POLL_MS : AGENTS_HIDDEN_POLL_MS;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void poll(), delay());
  };

  const publish = (next: AgentsState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  async function poll(): Promise<void> {
    clearTimeout(timer);
    const controller = new AbortController();
    inFlight = controller;
    const timeout = setTimeout(
      () => controller.abort(new Error("Engine request timed out")),
      AGENTS_REQUEST_TIMEOUT_MS,
    );
    let settled = false;
    let slow: ReturnType<typeof setTimeout> | undefined;
    const askWhenSlow = (taken: NonNullable<typeof takenByAnother>) => {
      slow = setTimeout(async () => {
        const isTaken = await taken(controller.signal).catch(() => false);
        if (settled) return;
        if (isTaken) controller.abort(new Error("Another program has the engine's port"));
        else askWhenSlow(taken);
      }, AGENTS_SLOW_MS);
    };
    if (takenByAnother) askWhenSlow(takenByAnother);
    let next: AgentsState;
    try {
      const snapshot = await client.get("agents", AgentsSnapshot, { signal: controller.signal });
      next = { snapshot, error: null, updatedAt: Date.now() };
    } catch (error) {
      next = { ...state, error };
    } finally {
      settled = true;
      clearTimeout(timeout);
      clearTimeout(slow);
    }
    // Everyone unsubscribed while this was running (and maybe subscribed again): drop the answer.
    if (inFlight !== controller) return;
    inFlight = undefined;
    failures = next.error === null ? 0 : failures + 1;
    schedule();
    publish(next);
  }

  const onVisibilityChange = () => {
    // A running poll schedules the next one itself, using the new visibility.
    if (inFlight) return;
    if (visibility.isVisible()) void poll();
    else schedule();
  };

  const stop = () => {
    clearTimeout(timer);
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
