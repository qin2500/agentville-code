/**
 * An in-page stand-in for the engine's terminal routes, for browser tests of the surface and keys.
 * Its PTY echoes what is typed, as a terminal in cooked mode does. The real engine is covered by
 * `session.engine.test.ts`.
 */
import type { TermClientFrame, TermOpenRequest } from "@t3tools/agentville-contracts";

import type { OpenOutcome, TerminalSocket, TerminalTransport } from "../transport";

const encoder = new TextEncoder();

class FakeSocket implements TerminalSocket {
  binaryType: BinaryType = "arraybuffer";
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  /** Every frame the page sent, parsed. */
  readonly sent: TermClientFrame[] = [];
  /** Echo typed input back as output. */
  echo = true;

  constructor(
    readonly agentId: string,
    snapshot: string,
    grid: { readonly cols: number; readonly rows: number },
  ) {
    // A real socket opens after the page has set its handlers.
    setTimeout(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.(new Event("open"));
      this.frame({
        type: "attached",
        name: agentId,
        kind: "attach",
        replay: snapshot.length,
        ...grid,
      });
      this.output(snapshot);
    }, 0);
  }

  /** Input frames' data, in order. */
  get typed(): string[] {
    return this.sent.flatMap((frame) => (frame.type === "input" ? [frame.data] : []));
  }

  get resizes() {
    return this.sent.filter((frame) => frame.type === "resize");
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error("socket not open");
    const frame = JSON.parse(data) as TermClientFrame;
    this.sent.push(frame);
    if (frame.type === "ping") this.frame({ type: "pong" });
    if (frame.type === "input" && this.echo) this.output(frame.data.replaceAll("\r", "\r\n"));
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    queueMicrotask(() => this.onclose?.({ code, reason, wasClean: true } as CloseEvent));
  }

  /** Output from the PTY (a binary frame). */
  output(text: string): void {
    if (this.readyState !== 1) return;
    const bytes = encoder.encode(text);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    this.onmessage?.(new MessageEvent("message", { data: buffer }));
  }

  /** A control frame from the engine. */
  frame(message: object): void {
    if (this.readyState !== 1) return;
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
  }

  /** The connection dropped (a blip, sleep, a restart). */
  drop(code = 1006): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code, reason: "", wasClean: false } as CloseEvent);
  }
}

export interface FakeEngine {
  readonly transport: TerminalTransport;
  readonly sockets: FakeSocket[];
  /** `open` calls per agent, with their bodies. */
  readonly opens: Array<{ readonly agentId: string; readonly body: TermOpenRequest }>;
  readonly stops: string[];
  /** The last socket for an agent. */
  readonly socket: (agentId: string) => FakeSocket | undefined;
  /** What a (re-)attach shows first; defaults to a prompt. */
  snapshot: (agentId: string) => string;
  /** Answer `open` with this instead, until cleared. */
  refuse: OpenOutcome | null;
}

export function createFakeEngine(): FakeEngine {
  const sockets: FakeSocket[] = [];
  const opens: FakeEngine["opens"] = [];
  const stops: string[] = [];
  const tickets = new Map<string, string>();
  const engine: FakeEngine = {
    sockets,
    opens,
    stops,
    socket: (agentId) => sockets.findLast((socket) => socket.agentId === agentId),
    snapshot: () => "fake-claude> ",
    refuse: null,
    transport: {
      open: async (agentId, body) => {
        opens.push({ agentId, body });
        if (engine.refuse) return engine.refuse;
        const ticket = `ticket-${opens.length}`;
        tickets.set(ticket, agentId);
        return {
          _tag: "Opened",
          result: { ticket, existing: false, kind: "attach", name: agentId, boot: "boot-1" },
        };
      },
      stop: async (agentId) => {
        stops.push(agentId);
        const socket = engine.socket(agentId);
        socket?.frame({ type: "exit", code: 0, signal: null, why: "stop" });
        socket?.close(1000, "exited");
        return { _tag: "Stopped" };
      },
      jobState: async () => "pending",
      connect: async (ticket) => {
        const agentId = tickets.get(ticket) ?? "unknown";
        const socket = new FakeSocket(agentId, engine.snapshot(agentId), { cols: 100, rows: 30 });
        sockets.push(socket);
        return socket;
      },
    },
  };
  return engine;
}
