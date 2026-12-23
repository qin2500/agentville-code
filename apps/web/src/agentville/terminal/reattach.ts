/**
 * What a background job's pane does when its `claude attach` client ends because the job was
 * respawned (an account switch, a pool flip, a restart). Ported from Agentville's
 * `web/src/term-reattach.js`; keep the two in step.
 */

export const POLL_MS = 2000;
export const GIVE_UP_MS = 3 * 60_000;
export const MAX_RESTARTS = 5;
export const RESTART_WINDOW_MS = 10 * 60_000;

/**
 * Only a clean exit (code 0, no signal) of an attach pane that was not a pop-out, idle end, stop or
 * shutdown, and that has not restarted MAX_RESTARTS times in RESTART_WINDOW_MS.
 */
export function shouldAutoReattach(input: {
  readonly kind: string | null;
  readonly code: number | null;
  readonly signal: string | null;
  readonly why: string | null;
  readonly restarts: ReadonlyArray<number>;
  readonly now: number;
}): boolean {
  if (input.kind !== "attach") return false;
  if (input.signal || input.code !== 0) return false;
  if (
    input.why === "popout" ||
    input.why === "idle" ||
    input.why === "shutdown" ||
    input.why === "stop"
  ) {
    return false;
  }
  const recent = input.restarts.filter((at) => input.now - at < RESTART_WINDOW_MS).length;
  return recent < MAX_RESTARTS;
}

/** A job poll's answer: start (live again), wait, or give up (stopped, removed, or too late). */
export function nextReattachStep(input: {
  readonly state: string;
  readonly startedAt: number;
  readonly now: number;
}): "start" | "wait" | "giveup" {
  if (input.state === "live") return "start";
  if (input.state === "stopped" || input.state === "gone") return "giveup";
  return input.now - input.startedAt >= GIVE_UP_MS ? "giveup" : "wait";
}
