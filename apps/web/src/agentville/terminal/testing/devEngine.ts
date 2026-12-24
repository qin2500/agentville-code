/** The throwaway engine for terminal tests, and a transport to it whose sockets tests can control. */
import { createHttpTerminalTransport, type TerminalSocket } from "../transport";
import type { DevEngine } from "./engineProcess";

export { startDevEngine, type DevEngine } from "./engineProcess";

/** A socket the test can drop, freeze (a laptop asleep) or delay, around Node's WebSocket. */
export interface ControlledSocket extends TerminalSocket {
  /** Messages the page sent, parsed. */
  readonly sent: unknown[];
  /** Drop it as a network blip does: the page sees a close without a reason. */
  readonly kill: () => void;
  /** Swallow everything both ways, as a socket that looks open after sleep. */
  frozen: boolean;
  /** Hold the first binary frame (the snapshot) back this long. */
  delaySnapshotMs: number;
}

/** A transport straight to the dev engine (as its own page), whose sockets tests can control. */
export function devEngineTransport(engine: Pick<DevEngine, "url" | "port">) {
  const sockets: ControlledSocket[] = [];
  let failOpens = false;
  let delaySnapshotMs = 0;
  let opens = 0;
  const transport = createHttpTerminalTransport({
    httpBase: `${engine.url}/api`,
    wsBase: `ws://127.0.0.1:${engine.port}/api`,
    fetch: async (input, init) => {
      if (init?.method === "POST") opens++;
      if (failOpens && init?.method === "POST") {
        return new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
      }
      return fetch(input, {
        ...init,
        headers: { origin: engine.url, ...(init?.headers as Record<string, string> | undefined) },
      });
    },
    createSocket: (url) => {
      const socket = controlled(url, engine.url);
      socket.delaySnapshotMs = delaySnapshotMs;
      sockets.push(socket);
      return socket;
    },
  });
  return {
    transport,
    sockets,
    /** The socket most recently opened. */
    last: () => sockets.at(-1)!,
    /** Start and re-attach requests so far. */
    get opens() {
      return opens;
    },
    /** Refuse every start or re-attach with 503 until set back. */
    set failOpens(value: boolean) {
      failOpens = value;
    },
    /** Hold back the snapshot of every socket opened from now on. */
    set delaySnapshotMs(value: number) {
      delaySnapshotMs = value;
    },
  };
}

type NodeWebSocketConstructor = new (
  url: string,
  init: { readonly headers: Record<string, string> },
) => WebSocket;

function controlled(url: string, origin: string): ControlledSocket {
  const NodeWebSocket = WebSocket as unknown as NodeWebSocketConstructor;
  const inner = new NodeWebSocket(url, { headers: { origin } });
  inner.binaryType = "arraybuffer";
  let killed = false;
  let firstBinary = true;
  const socket: ControlledSocket = {
    sent: [],
    frozen: false,
    delaySnapshotMs: 0,
    binaryType: "arraybuffer",
    get readyState() {
      return killed ? 3 : inner.readyState;
    },
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send(data) {
      if (killed || socket.frozen) return;
      socket.sent.push(JSON.parse(data));
      inner.send(data);
    },
    close(code, reason) {
      inner.close(code, reason);
    },
    kill() {
      if (killed) return;
      killed = true;
      inner.close();
      socket.onclose?.({ code: 1006, reason: "", wasClean: false } as CloseEvent);
    },
  };
  // While the snapshot is held back, later frames wait behind it, in order.
  let held: MessageEvent[] | null = null;
  inner.onmessage = (event) => {
    if (killed || socket.frozen) return;
    if (held) {
      held.push(event);
      return;
    }
    if (typeof event.data !== "string" && firstBinary) {
      firstBinary = false;
      if (socket.delaySnapshotMs > 0) {
        held = [event];
        setTimeout(() => {
          const queued = held ?? [];
          held = null;
          for (const message of queued) if (!killed) socket.onmessage?.(message);
        }, socket.delaySnapshotMs);
        return;
      }
    }
    socket.onmessage?.(event);
  };
  inner.onclose = (event) => {
    if (!killed) socket.onclose?.(event);
  };
  inner.onerror = (event) => socket.onerror?.(event);
  return socket;
}
