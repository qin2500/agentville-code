/**
 * The terminals this page keeps live. The last few shown stay attached while hidden (KEEP, the one
 * on screen included), so switching back is instant. One hidden for HIDDEN_MS, or pushed out of
 * the set, only detaches: its PTY lives on until the engine ends it idle.
 */
import { TerminalHandle, type TerminalHandleOptions } from "./handle";
import { pageTerminalTransport, type TerminalTransport } from "./transport";

const KEEP = 4;
const HIDDEN_MS = 10 * 60_000;

interface Entry {
  readonly handle: TerminalHandle;
  hideTimer: ReturnType<typeof setTimeout> | null;
}

/** Least recently shown first. */
const entries = new Map<string, Entry>();
let transport: TerminalTransport | null = null;
let handleOptions: Partial<Omit<TerminalHandleOptions, "agentId">> = {};

/** Tests and stories swap the engine for a fake. */
export function configureTerminals(options: Partial<Omit<TerminalHandleOptions, "agentId">>): void {
  handleOptions = options;
  transport = options.transport ?? null;
}

/**
 * The live terminal for `agentId`, kept or new. One that has ended starts afresh when shown, as
 * opening it always has; one that runs re-attaches without a reset.
 */
export function acquireTerminal(agentId: string): TerminalHandle {
  let entry = entries.get(agentId);
  if (entry && (entry.handle.isDisposed || entry.handle.session.isOver)) {
    disposeEntry(agentId, entry);
    entry = undefined;
  }
  if (!entry) {
    transport ??= pageTerminalTransport();
    entry = {
      handle: new TerminalHandle({ ...handleOptions, transport, agentId }),
      hideTimer: null,
    };
  }
  if (entry.hideTimer) clearTimeout(entry.hideTimer);
  entry.hideTimer = null;
  entries.delete(agentId);
  entries.set(agentId, entry); // most recently shown last
  return entry.handle;
}

/** A pane let go of it: it stays live, hidden, until evicted or HIDDEN_MS pass. */
export function releaseTerminal(handle: TerminalHandle): void {
  const entry = entries.get(handle.agentId);
  if (!entry || entry.handle !== handle) return;
  handle.unmount();
  if (entry.hideTimer) clearTimeout(entry.hideTimer);
  entry.hideTimer = setTimeout(() => disposeEntry(handle.agentId, entry), HIDDEN_MS);
  evict();
}

/** Keep KEEP terminals besides the ones on screen; the least recently shown go first. */
function evict() {
  const shown = [...entries.values()].filter((entry) => entry.handle.isShown).length;
  const limit = shown + KEEP - 1;
  for (const [agentId, entry] of entries) {
    if (entries.size <= limit) break;
    if (!entry.handle.isShown) disposeEntry(agentId, entry);
  }
}

function disposeEntry(agentId: string, entry: Entry) {
  if (entry.hideTimer) clearTimeout(entry.hideTimer);
  entry.hideTimer = null;
  entry.handle.dispose();
  if (entries.get(agentId) === entry) entries.delete(agentId);
}

/** Agent ids with a live terminal on this page, least recently shown first. */
export function keptTerminals(): string[] {
  return [...entries.keys()];
}

/** Drop every terminal (tests). PTYs keep running on the engine. */
export function resetTerminals(): void {
  for (const [agentId, entry] of entries) disposeEntry(agentId, entry);
  transport = null;
  handleOptions = {};
}
