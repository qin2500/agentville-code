/**
 * `/api/agentville/*` → the engine's `/api/*` through a scoped allowlist, local-only in v1. The
 * engine trusts its own Origin and `X-Agentville-UI: 1`, so this forwards only content headers,
 * sets Origin itself and adds the UI header only on operate routes.
 */
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeNet from "node:net";
import * as Option from "effect/Option";
import {
  HttpClient,
  HttpClientRequest,
  HttpMethod,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import * as Socket from "effect/socket/Socket";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";

import { authenticateMediaRequest, failEnvironmentInternal } from "../auth/http.ts";
import { INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT } from "../auth/EnvironmentAuth.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { deriveAuthClientMetadata } from "../auth/utils.ts";
import { upstreamWebSocketConstructor } from "../device/DeviceHubProxy.ts";
import { requestUrl } from "../requestUrl.ts";
import * as AgentvilleEngine from "./AgentvilleEngine.ts";

export const AGENTVILLE_ROUTE_PREFIX = "/api/agentville";
export const AGENTVILLE_STATUS_PATH = `${AGENTVILLE_ROUTE_PREFIX}/_status`;
export const ARTIFACT_VIEW_PREFIX = "/artifact-view";

export type EngineRouteMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "WS";

export interface EngineRoute {
  readonly method: EngineRouteMethod;
  /** The engine path after `/api`, with `:name` for one path segment. */
  readonly path: string;
  readonly scope: AuthEnvironmentScope;
}

const READ_SCOPES: ReadonlySet<AuthEnvironmentScope> = new Set([
  "orchestration:read",
  "terminal:read",
  "filesystem:read",
  "diagnostics:read",
  "access:read",
  "relay:read",
]);

/** Operate routes may change engine state, so only they get `X-Agentville-UI: 1`. */
export const isOperateScope = (scope: AuthEnvironmentScope) => !READ_SCOPES.has(scope);

const route = (
  method: EngineRouteMethod,
  path: string,
  scope: AuthEnvironmentScope,
): EngineRoute => ({ method, path, scope });

/**
 * Every engine route a T3 client may reach. Anything else is a 404. Reads need a read scope;
 * a route that changes state needs the operate scope for its domain (accounts and keychain →
 * `providers:manage`, terminals → `terminal:operate`, settings → `settings:write`).
 */
export const ENGINE_ROUTES: ReadonlyArray<EngineRoute> = [
  route("GET", "/engine", AuthOrchestrationReadScope),
  route("GET", "/agents", AuthOrchestrationReadScope),
  route("GET", "/world-plan", AuthOrchestrationReadScope),
  route("PUT", "/world-plan", AuthSettingsWriteScope),
  route("GET", "/term/:id/job", AuthTerminalReadScope),
  route("POST", "/term/:id", AuthTerminalOperateScope),
  route("DELETE", "/term/:id", AuthTerminalOperateScope),
  route("WS", "/term/ws", AuthTerminalOperateScope),
];

interface CompiledRoute extends EngineRoute {
  readonly pattern: RegExp;
}

export const compileRoutes = (routes: ReadonlyArray<EngineRoute>): ReadonlyArray<CompiledRoute> =>
  routes.map((entry) => {
    if (entry.method !== "GET" && !isOperateScope(entry.scope)) {
      throw new Error(
        `Agentville route ${entry.method} ${entry.path} changes state; give it an operate scope.`,
      );
    }
    if (!/^(\/([a-z0-9-]+|:[a-z]+))+$/i.test(entry.path)) {
      throw new Error(`Agentville route path ${entry.path} is not a plain path.`);
    }
    const source = entry.path.replace(/:[a-z]+/gi, "[^/]+");
    return { ...entry, pattern: new RegExp(`^${source}$`) };
  });

export type RouteMatch =
  | { readonly _tag: "Matched"; readonly route: EngineRoute }
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "MethodNotAllowed" };

export const matchRoute = (
  routes: ReadonlyArray<CompiledRoute>,
  method: string,
  enginePath: string,
  upgrade: boolean,
): RouteMatch => {
  const onPath = routes.filter((entry) => entry.pattern.test(enginePath));
  if (onPath.length === 0) return { _tag: "NotFound" };
  const wanted = upgrade ? "WS" : method === "HEAD" ? "GET" : method;
  const found = onPath.find((entry) => entry.method === wanted);
  return found ? { _tag: "Matched", route: found } : { _tag: "MethodNotAllowed" };
};

/** Session subjects minted on this machine: the desktop shell, the CLI's startup link, dev auth. */
const LOCAL_SESSION_SUBJECTS: ReadonlySet<string> = new Set([
  "desktop-bootstrap",
  INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT,
  "reusable-dev-token",
  "reusable-dev-token-child",
]);

export const isLocalSessionSubject = (subject: string) => LOCAL_SESSION_SUBJECTS.has(subject);

const isLoopbackAddress = (address: string) =>
  (NodeNet.isIPv4(address) && address.startsWith("127.")) || address === "::1";

const isLoopbackHostHeader = (value: string | undefined) => {
  if (value === undefined) return false;
  let url: URL;
  try {
    url = new URL(`http://${value.split(",")[0]!.trim()}`);
  } catch {
    return false;
  }
  return url.hostname === "localhost" || isLoopbackAddress(url.hostname.replace(/^\[|\]$/g, ""));
};

/**
 * Whether the request came from this machine. Tailscale Serve and tunnels connect over loopback,
 * so the peer address alone is not enough: this takes the client address as `auth/utils.ts`
 * resolves it (the entry a loopback proxy appended), refuses Cloudflare and RFC 7239 forwarding,
 * and requires a loopback Host so a dev server that proxies LAN clients does not pass either.
 */
export const isLocalClientRequest = (request: HttpServerRequest.HttpServerRequest): boolean => {
  if (request.headers["cf-ray"] !== undefined) return false;
  if (request.headers["forwarded"] !== undefined) return false;
  const forwardedHost = request.headers["x-forwarded-host"];
  if (forwardedHost !== undefined && !isLoopbackHostHeader(forwardedHost)) return false;
  if (!isLoopbackHostHeader(request.headers.host)) return false;
  const address = deriveAuthClientMetadata({ request }).ipAddress;
  return address !== undefined && isLoopbackAddress(address);
};

const refuse = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: { "cache-control": "no-store" } });

const refuseRemote = () => refuse(403, "Agentville is available on this machine only.");

/** Authenticates with `scope` and refuses sessions that were not bootstrapped on this machine. */
const authenticateLocal = Effect.fnUntraced(function* (scope: AuthEnvironmentScope) {
  const session = yield* authenticateMediaRequest(scope);
  return isLocalSessionSubject(session.subject) ? Option.some(session) : Option.none();
});

/**
 * The only client headers the engine sees. Cookies, Authorization, DPoP, `x-agentville-*`,
 * `sec-fetch-*`, forwarding headers and the client's Host and Origin never pass.
 */
const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "content-type",
  "if-none-match",
  "if-modified-since",
  "range",
] as const;

/** T3's own credentials ride in the query for sockets and media; the engine never sees them. */
const T3_QUERY_PARAMS = ["wsTicket", "dpop"] as const;

export const engineRequestHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  baseUrl: string,
  operate: boolean,
): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  // The engine accepts loopback Host and Origin equal to its own origin; Host follows the URL.
  headers.origin = baseUrl;
  if (operate) headers["x-agentville-ui"] = "1";
  return headers;
};

const DROPPED_RESPONSE_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  // An engine cookie or Clear-Site-Data would apply to T3's origin.
  "set-cookie",
  "clear-site-data",
  "content-security-policy",
  "access-control-allow-origin",
  "access-control-allow-credentials",
]);

const engineSearch = (url: URL) => {
  const search = new URLSearchParams(url.search);
  for (const name of T3_QUERY_PARAMS) search.delete(name);
  return search.size > 0 ? `?${search.toString()}` : "";
};

const engineDown = () =>
  HttpServerResponse.jsonUnsafe(
    { error: "The Agentville engine is not running.", health: "down" },
    { status: 503, headers: { "cache-control": "no-store" } },
  );

const proxyHttp = Effect.fn("AgentvilleProxy.proxyHttp")(function* (
  request: HttpServerRequest.HttpServerRequest,
  upstreamUrl: string,
  headers: Record<string, string>,
  contentSecurityPolicy: string,
) {
  const method = request.method;
  if (!HttpMethod.isHttpMethod(method)) {
    return refuse(405, "Method not allowed");
  }
  const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
  const upstreamRequest = HttpClientRequest.make(method)(upstreamUrl).pipe(
    HttpClientRequest.setHeaders(headers),
    method === "GET" || method === "HEAD"
      ? (self) => self
      : HttpClientRequest.bodyStream(request.stream, {
          contentType: request.headers["content-type"],
        }),
  );
  const response = yield* httpClient.execute(upstreamRequest).pipe(Effect.option);
  if (Option.isNone(response)) return engineDown();
  const responseHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.value.headers)) {
    if (DROPPED_RESPONSE_HEADERS.has(name) || value === undefined) continue;
    responseHeaders[name] = value;
  }
  responseHeaders["cache-control"] = "no-store";
  responseHeaders["x-content-type-options"] = "nosniff";
  responseHeaders["content-security-policy"] = contentSecurityPolicy;
  return HttpServerResponse.stream(response.value.stream, {
    status: response.value.status,
    headers: responseHeaders,
    ...(responseHeaders["content-type"] ? { contentType: responseHeaders["content-type"] } : {}),
  });
});

const pumpFrames =
  /* Frame pumping runs continuously; a span per frame stream adds no diagnostic value. */
  Effect.fnUntraced(function* (source: Socket.Socket, sink: Socket.Writer) {
    const { pull } = yield* source.reader;
    while (true) {
      yield* sink.writeAll(yield* pull);
    }
  });

const proxyWebSocket = Effect.fn("AgentvilleProxy.proxyWebSocket")(function* (
  request: HttpServerRequest.HttpServerRequest,
  upstreamUrl: string,
  headers: Record<string, string>,
) {
  const transport = NodeHttpServerRequest.toIncomingMessage(request).socket;
  const client = yield* request.upgrade;
  // Handshake headers select the `ws` package, which can set Origin.
  const upstream = yield* Socket.makeWebSocket(upstreamUrl, {
    openTimeout: "10 seconds",
    headers,
  }).pipe(Effect.provide(upstreamWebSocketConstructor));
  yield* Effect.scoped(
    Effect.gen(function* () {
      const writeToClient = yield* client.writer;
      const writeToUpstream = yield* upstream.writer;
      return yield* Effect.raceFirst(
        pumpFrames(upstream, writeToClient),
        pumpFrames(client, writeToUpstream),
      );
    }),
  ).pipe(Effect.ensuring(Effect.sync(() => transport.destroy())), Effect.ignoreCause);
  return HttpServerResponse.empty();
});

const isWebSocketUpgrade = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers.upgrade?.toLowerCase() === "websocket";

/** API responses are data; opened as a page they get an opaque origin and no script. */
const API_CSP = "default-src 'none'; sandbox";
/** Artifacts are agent-written pages: scripts run, but in an opaque origin with no T3 access. */
export const ARTIFACT_CSP = "sandbox allow-scripts";

export const makeProxyHandler = (routes: ReadonlyArray<EngineRoute> = ENGINE_ROUTES) => {
  const compiled = compileRoutes(routes);
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    if (Option.isNone(url) || !url.value.pathname.startsWith(`${AGENTVILLE_ROUTE_PREFIX}/`)) {
      return refuse(400, "Bad request");
    }
    const enginePath = url.value.pathname.slice(AGENTVILLE_ROUTE_PREFIX.length);
    const upgrade = isWebSocketUpgrade(request);
    const match = matchRoute(compiled, request.method, enginePath, upgrade);
    if (match._tag === "NotFound") return refuse(404, "Not found");
    if (match._tag === "MethodNotAllowed") return refuse(405, "Method not allowed");
    if (!isLocalClientRequest(request)) return refuseRemote();
    const session = yield* authenticateLocal(match.route.scope);
    if (Option.isNone(session)) return refuseRemote();

    const engine = yield* AgentvilleEngine.AgentvilleEngine;
    const headers = engineRequestHeaders(
      request,
      engine.baseUrl,
      isOperateScope(match.route.scope),
    );
    const upstreamUrl = `${engine.baseUrl}/api${enginePath}${engineSearch(url.value)}`;
    if (!upgrade) return yield* proxyHttp(request, upstreamUrl, headers, API_CSP);

    // A revoked session closes its engine terminal too.
    const sessions = yield* SessionStore.SessionStore;
    const invalidated = sessions.awaitInvalidation(session.value.sessionId).pipe(
      Effect.catchTags({
        SessionCredentialVerificationError: (error) =>
          failEnvironmentInternal("internal_error", error).pipe(Effect.ignore),
      }),
    );
    return yield* Effect.raceFirst(
      proxyWebSocket(request, upstreamUrl.replace(/^http/, "ws"), headers),
      invalidated.pipe(Effect.as(HttpServerResponse.empty())),
    );
  });
};

const statusHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!isLocalClientRequest(request)) return refuseRemote();
  const session = yield* authenticateLocal(AuthOrchestrationReadScope);
  if (Option.isNone(session)) return refuseRemote();
  const engine = yield* AgentvilleEngine.AgentvilleEngine;
  const status = yield* engine.status;
  return HttpServerResponse.jsonUnsafe(status, { headers: { "cache-control": "no-store" } });
});

const artifactHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (Option.isNone(url) || !url.value.pathname.startsWith(`${ARTIFACT_VIEW_PREFIX}/`)) {
    return refuse(400, "Bad request");
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return refuse(405, "Method not allowed");
  }
  if (!isLocalClientRequest(request)) return refuseRemote();
  const session = yield* authenticateLocal(AuthOrchestrationReadScope);
  if (Option.isNone(session)) return refuseRemote();
  const engine = yield* AgentvilleEngine.AgentvilleEngine;
  const upstreamUrl = `${engine.baseUrl}${url.value.pathname}${engineSearch(url.value)}`;
  return yield* proxyHttp(
    request,
    upstreamUrl,
    engineRequestHeaders(request, engine.baseUrl, false),
    ARTIFACT_CSP,
  );
});

export const makeRoutesLayer = (routes: ReadonlyArray<EngineRoute> = ENGINE_ROUTES) =>
  Layer.mergeAll(
    HttpRouter.add("GET", AGENTVILLE_STATUS_PATH, statusHandler),
    HttpRouter.add("*", `${AGENTVILLE_ROUTE_PREFIX}/*`, makeProxyHandler(routes)),
    HttpRouter.add("*", `${ARTIFACT_VIEW_PREFIX}/*`, artifactHandler),
  );

export const routesLayer = makeRoutesLayer();
