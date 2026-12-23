/**
 * Reaches the engine's `/api/term*` through the server's `/api/agentville/term*` proxy. The desktop
 * page is on another origin: it sends the bearer token over HTTP and a media ticket (`wsTicket`) on
 * the socket URL, since a WebSocket carries no headers.
 */
import {
  TermEnded,
  TermJobState,
  TermOpenResult,
  type TermOpenRequest,
} from "@t3tools/agentville-contracts";
import * as Schema from "effect/Schema";

import { isElectron } from "../../env";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import {
  isLoopbackHostname,
  resolvePrimaryEnvironmentHttpUrl,
} from "../../environments/primary/target";

/** The parts of a WebSocket the session uses; the browser's and Node's both fit. */
export interface TerminalSocket {
  binaryType: BinaryType;
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type OpenOutcome =
  | { readonly _tag: "Opened"; readonly result: TermOpenResult }
  /** 410 on a re-attach: the session ended while the page was away. */
  | { readonly _tag: "Ended"; readonly why: string }
  | { readonly _tag: "Refused"; readonly status: number; readonly error: string | null }
  /** The server did not answer at all. */
  | { readonly _tag: "Unreachable" };

export type StopOutcome =
  | { readonly _tag: "Stopped" }
  | { readonly _tag: "Refused"; readonly status: number; readonly error: string | null }
  | { readonly _tag: "Unreachable" };

export interface TerminalTransport {
  readonly open: (agentId: string, body: TermOpenRequest) => Promise<OpenOutcome>;
  readonly stop: (agentId: string) => Promise<StopOutcome>;
  /** `live`, `pending`, `stopped` or `gone`; `pending` when the server does not say. */
  readonly jobState: (agentId: string, since: number) => Promise<string>;
  readonly connect: (ticket: string) => Promise<TerminalSocket>;
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpTerminalTransportOptions {
  /** The engine's `/api` as this page reaches it, such as `/api/agentville`. */
  readonly httpBase: string;
  /** The same for sockets: `ws://…/api/agentville`. */
  readonly wsBase: string | (() => Promise<string> | string);
  readonly fetch?: Fetch;
  /** Extra socket query parameters (a T3 media ticket), fetched for every connect. */
  readonly socketQuery?: () => Promise<Record<string, string>>;
  readonly createSocket?: (url: string) => TerminalSocket;
}

const errorOf = (body: unknown): string | null =>
  typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
    ? body.error
    : null;

const decodeOpen = Schema.decodeUnknownOption(TermOpenResult);
const decodeEnded = Schema.decodeUnknownOption(TermEnded);
const decodeJob = Schema.decodeUnknownOption(TermJobState);

export function createHttpTerminalTransport(
  options: HttpTerminalTransportOptions,
): TerminalTransport {
  const base = options.httpBase.replace(/\/+$/, "");
  const send: Fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const path = (agentId: string, rest = "") => `${base}/term/${encodeURIComponent(agentId)}${rest}`;

  const request = async (url: string, init: RequestInit) => {
    try {
      const response = await send(url, init);
      const body: unknown = await response.json().catch(() => undefined);
      return { response, body };
    } catch {
      return null;
    }
  };

  return {
    open: async (agentId, body) => {
      const answer = await request(path(agentId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!answer) return { _tag: "Unreachable" };
      const { response, body: json } = answer;
      if (response.ok) {
        const result = decodeOpen(json);
        return result._tag === "Some"
          ? { _tag: "Opened", result: result.value }
          : { _tag: "Refused", status: 502, error: null };
      }
      if (response.status === 410) {
        const ended = decodeEnded(json);
        if (ended._tag === "Some") return { _tag: "Ended", why: ended.value.why };
      }
      return { _tag: "Refused", status: response.status, error: errorOf(json) };
    },
    stop: async (agentId) => {
      const answer = await request(path(agentId), { method: "DELETE" });
      if (!answer) return { _tag: "Unreachable" };
      return answer.response.ok
        ? { _tag: "Stopped" }
        : { _tag: "Refused", status: answer.response.status, error: errorOf(answer.body) };
    },
    jobState: async (agentId, since) => {
      const answer = await request(path(agentId, `/job?since=${since}`), { method: "GET" });
      if (!answer?.response.ok) return "pending";
      const job = decodeJob(answer.body);
      return job._tag === "Some" ? job.value.state : "pending";
    },
    connect: async (ticket) => {
      const query = new URLSearchParams({ ticket, ...(await options.socketQuery?.()) });
      const wsBase = typeof options.wsBase === "string" ? options.wsBase : await options.wsBase();
      const url = `${wsBase.replace(/\/+$/, "")}/term/ws?${query}`;
      const socket = options.createSocket?.(url) ?? new WebSocket(url);
      socket.binaryType = "arraybuffer";
      return socket;
    },
  };
}

const ENGINE_PATH = "/api/agentville";

/** The desktop shell's requests go to the local server with its bearer token, never elsewhere. */
async function desktopFetch(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(input));
  if (!isLoopbackHostname(url.hostname)) throw new Error("Terminals require a local server");
  const token = await readDesktopPrimaryBearerToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(url, { ...init, headers, redirect: "error" });
}

/** How this page reaches the engine's `/api` over HTTP: the proxy path and a fetch with its auth. */
export function pageEngineHttp(): { readonly httpBase: string; readonly fetch: Fetch } {
  return {
    httpBase: ENGINE_PATH,
    fetch: isElectron ? desktopFetch : (input, init) => globalThis.fetch(input, init),
  };
}

const decodeMediaTicket = Schema.decodeUnknownSync(Schema.Struct({ ticket: Schema.String }));

/** This page's transport: same-origin with cookies in the browser, bearer and tickets on desktop. */
export function pageTerminalTransport(): TerminalTransport {
  if (!isElectron) {
    return createHttpTerminalTransport({
      httpBase: ENGINE_PATH,
      wsBase: () =>
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${ENGINE_PATH}`,
    });
  }
  return createHttpTerminalTransport({
    httpBase: ENGINE_PATH,
    fetch: desktopFetch,
    wsBase: () => resolvePrimaryEnvironmentHttpUrl(ENGINE_PATH).replace(/^http/, "ws"),
    socketQuery: async () => {
      const response = await desktopFetch("/api/auth/websocket-ticket/media", { method: "POST" });
      if (!response.ok) throw new Error(`Socket ticket refused (${response.status})`);
      const minted = decodeMediaTicket(await response.json());
      return { wsTicket: minted.ticket };
    },
  });
}
