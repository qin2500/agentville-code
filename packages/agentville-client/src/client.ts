/**
 * HTTP client for the Agentville engine API.
 *
 * `baseUrl` stands for the engine's `/api`: `/api/agentville` through the Agentville Code
 * server, or `http://127.0.0.1:5275/api` against the engine itself.
 */
// oxlint-disable effecttsgo/global-fetch, effecttsgo/extends-native-error -- a Promise client, no Effect runtime.
import * as Schema from "effect/Schema";

/** The engine refuses a change without it. The server proxy decides whether a caller may send it. */
const OPERATE_HEADER = "X-Agentville-UI";

export interface EngineClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof globalThis.fetch;
}

export interface EngineRequestOptions {
  readonly signal?: AbortSignal;
}

export interface EnginePostOptions extends EngineRequestOptions {
  /** Mark the request as a user's action that may change something. */
  readonly operate?: boolean;
}

/** A schema that decodes without services. */
export type EngineSchema<A> = Schema.Codec<A, unknown, never, unknown>;

export interface EngineClient {
  readonly get: <A>(
    path: string,
    schema: EngineSchema<A>,
    options?: EngineRequestOptions,
  ) => Promise<A>;
  readonly post: <A>(
    path: string,
    body: unknown,
    schema: EngineSchema<A>,
    options?: EnginePostOptions,
  ) => Promise<A>;
}

/** A non-2xx answer. `body` is the parsed JSON, when there was any. */
export class EngineRequestError extends Error {
  override readonly name = "EngineRequestError";
  readonly status: number;
  readonly body: unknown;

  constructor(path: string, status: number, body: unknown) {
    const detail =
      typeof body === "object" && body !== null && "error" in body ? `: ${String(body.error)}` : "";
    super(`Engine request ${path} failed with ${status}${detail}`);
    this.status = status;
    this.body = body;
  }
}

export function createEngineClient(options: EngineClientOptions): EngineClient {
  const base = options.baseUrl.replace(/\/+$/, "");

  async function request<A>(path: string, schema: EngineSchema<A>, init: RequestInit): Promise<A> {
    // Looked up per call, and never detached from `globalThis`: browsers reject a bare reference.
    const send = options.fetch ?? ((input, sendInit) => globalThis.fetch(input, sendInit));
    const response = await send(`${base}/${path.replace(/^\/+/, "")}`, init);
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      throw new EngineRequestError(path, response.status, body);
    }
    const body: unknown = await response.json();
    return Schema.decodeUnknownSync(schema)(body);
  }

  const get: EngineClient["get"] = <A>(
    path: string,
    schema: EngineSchema<A>,
    { signal }: EngineRequestOptions = {},
  ) => request(path, schema, { method: "GET", ...(signal && { signal }) });

  const post: EngineClient["post"] = <A>(
    path: string,
    body: unknown,
    schema: EngineSchema<A>,
    { signal, operate }: EnginePostOptions = {},
  ) =>
    request(path, schema, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(operate === true && { [OPERATE_HEADER]: "1" }),
      },
      body: JSON.stringify(body ?? {}),
      ...(signal && { signal }),
    });

  return { get, post };
}
