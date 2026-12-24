/**
 * `/api/agentville/*` → the engine's `/api/*` through a scoped allowlist, local-only in v1. The
 * engine trusts its own Origin and `X-Agentville-UI: 1`, so this checks Origin itself, forwards
 * only content headers, and adds the UI header only on routes that opt in.
 */
import type { EngineStatus } from "@t3tools/agentville-contracts";
import {
  AuthPreviewOperateScope,
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import type { ServerAuthSessionMethod } from "@t3tools/contracts";
import { AGENTVILLE_API_PREFIX } from "@t3tools/shared/agentvilleHumanActions";
import * as Mac from "effect/crypto/Mac";
import * as Duration from "effect/Duration";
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
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";

import {
  authenticateMediaRequest,
  failEnvironmentInternal,
  failEnvironmentScopeRequired,
} from "../auth/http.ts";
import { INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT } from "../auth/EnvironmentAuth.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { deriveAuthClientMetadata } from "../auth/utils.ts";
import { upstreamWebSocketConstructor } from "../device/DeviceHubProxy.ts";
import * as ServerConfig from "../config.ts";
import { DESKTOP_RENDERER_ORIGINS } from "../httpCors.ts";
import * as PortHolder from "../process/portHolder.ts";
import { requestUrl } from "../requestUrl.ts";
import * as AgentvilleEngine from "./AgentvilleEngine.ts";
import { AGENTVILLE_VIA, AGENTVILLE_VIA_HEADER, ARTIFACT_VIEW_PREFIX } from "./config.ts";
import { takeHumanSecretHash } from "./humanSecret.ts";

const AGENTVILLE_ROUTE_PREFIX = AGENTVILLE_API_PREFIX;
const AGENTVILLE_STATUS_PATH = `${AGENTVILLE_ROUTE_PREFIX}/_status`;

export type EngineRouteMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "WS";

export interface EngineRoute {
  readonly method: EngineRouteMethod;
  /** The engine path after `/api`, with `:name` for one path segment. */
  readonly path: string;
  readonly scope: AuthEnvironmentScope;
  /**
   * Send `X-Agentville-UI: 1`, which the engine reserves for its own page. Only for an engine
   * route that reads the header, with a comment on the entry saying which check it unlocks.
   */
  readonly ui?: true;
  /**
   * How long to wait for the engine's answer, for a route that may outlast the default. Longer than
   * the engine's own waits, which the entry's comment names: giving up first reports a failure
   * while the engine goes on.
   */
  readonly timeout?: Duration.Input;
  /**
   * A decision only the person at the page may make: the request needs a browser session cookie
   * and an Origin, or the desktop app's own session and its per-launch secret (`isDesktopHuman`).
   * Any other bearer or DPoP client is refused. Writes only.
   */
  readonly humanOnly?: true;
  /** A second scope the session needs, for a route that acts in two domains. */
  readonly alsoScope?: AuthEnvironmentScope;
}

const READ_SCOPES: ReadonlySet<AuthEnvironmentScope> = new Set([
  "orchestration:read",
  "terminal:read",
  "filesystem:read",
  "diagnostics:read",
  "access:read",
  "relay:read",
]);

const isReadScope = (scope: AuthEnvironmentScope) => READ_SCOPES.has(scope);

const route = (
  method: EngineRouteMethod,
  path: string,
  scope: AuthEnvironmentScope,
  options: Pick<EngineRoute, "ui" | "humanOnly" | "timeout" | "alsoScope"> = {},
): EngineRoute => ({ method, path, scope, ...options });

/**
 * Every engine route a T3 client may reach. Anything else is a 404. Reads need a read scope;
 * a route that changes state needs the operate scope for its domain (accounts and keychain →
 * `providers:manage`, terminals → `terminal:operate`, settings → `settings:write`). No route
 * sends `X-Agentville-UI` unless its entry says `{ ui: true }` with a comment explaining why.
 */
export const ENGINE_ROUTES: ReadonlyArray<EngineRoute> = [
  route("GET", "/engine", AuthOrchestrationReadScope),
  route("GET", "/agents", AuthOrchestrationReadScope),
  // Opening an agent clears the notice it pushed. Pushing one stays with local tools, off this proxy.
  route("POST", "/notify/clear", AuthOrchestrationOperateScope),
  route("GET", "/search", AuthOrchestrationReadScope),
  route("GET", "/artifacts", AuthOrchestrationReadScope),
  route("WS", "/browsers/live", AuthPreviewOperateScope),
  // The engine only accepts browser-open acknowledgements from its own page.
  route("POST", "/browser/open/ack", AuthPreviewOperateScope, { ui: true }),
  route("GET", "/providers", AuthOrchestrationReadScope),
  // The engine requires the page header to enable agent starts, which only a person may do.
  route("PUT", "/providers/settings", AuthSettingsWriteScope, { ui: true, humanOnly: true }),
  route("GET", "/accounts", AuthProvidersManageScope),
  // The engine honours `force: true` (discard a pending provider sign-in) only with the UI header.
  route("POST", "/accounts/add/start", AuthProvidersManageScope, { ui: true, humanOnly: true }),
  // An Antigravity sign-in is checked by its CLI, for up to 40 seconds.
  route("POST", "/accounts/add/finish", AuthProvidersManageScope, { timeout: "1 minute" }),
  route("POST", "/accounts/add/cancel", AuthProvidersManageScope),
  route("GET", "/handoffs", AuthOrchestrationReadScope),
  route("POST", "/handoffs/:id/approve", AuthOrchestrationOperateScope),
  route("POST", "/handoffs/:id/retry", AuthOrchestrationOperateScope),
  route("POST", "/handoffs/:id/dismiss", AuthOrchestrationOperateScope),
  // Lets a running handoff finish (10 minutes), then stops one agent and resumes the other.
  route("POST", "/handoffs/:id/undo", AuthOrchestrationOperateScope, { timeout: "15 minutes" }),
  route("POST", "/account/undo", AuthProvidersManageScope),
  route("PATCH", "/accounts/:id", AuthProvidersManageScope, { humanOnly: true }),
  route("GET", "/spend", AuthOrchestrationReadScope),
  route("GET", "/usage-pause", AuthOrchestrationReadScope),
  route("GET", "/network", AuthOrchestrationReadScope),
  route("GET", "/vpn", AuthOrchestrationReadScope),
  route("GET", "/sub-limit", AuthOrchestrationReadScope),
  route("GET", "/switch-compact", AuthOrchestrationReadScope),
  route("GET", "/pool-pressure", AuthOrchestrationReadScope),
  route("GET", "/acted-stops", AuthOrchestrationReadScope),
  route("POST", "/autoswitch", AuthProvidersManageScope),
  route("POST", "/usage-pause", AuthSettingsWriteScope),
  route("POST", "/network/work", AuthProvidersManageScope),
  // Both ask the VPN helper app, which has 45 seconds.
  route("POST", "/vpn/setup", AuthSettingsWriteScope, { timeout: "1 minute" }),
  route("POST", "/vpn/enabled", AuthSettingsWriteScope, { timeout: "1 minute" }),
  route("POST", "/sub-limit", AuthSettingsWriteScope),
  route("POST", "/switch-compact", AuthSettingsWriteScope),
  route("POST", "/broadcast/preview", AuthOrchestrationOperateScope),
  route("POST", "/broadcast/send", AuthOrchestrationOperateScope),
  route("POST", "/fleet/preview", AuthOrchestrationOperateScope),
  route("POST", "/fleet/send", AuthOrchestrationOperateScope),
  route("GET", "/restore", AuthOrchestrationReadScope),
  // A restore starts terminals and messages the restarted agents, so it needs both scopes.
  route("POST", "/restore/preview", AuthTerminalOperateScope, {
    alsoScope: AuthOrchestrationOperateScope,
  }),
  // The engine restarts jobs one at a time and waits for each to come back before it answers.
  route("POST", "/restore/run", AuthTerminalOperateScope, {
    alsoScope: AuthOrchestrationOperateScope,
    timeout: "15 minutes",
  }),
  route("POST", "/restore/dismiss", AuthOrchestrationOperateScope),
  route("GET", "/gateway/status", AuthOrchestrationReadScope),
  route("GET", "/gateway/routes", AuthOrchestrationReadScope),
  // The engine checks the UI header to list the owner’s complete outbox.
  route("GET", "/gateway/outbox", AuthOrchestrationOperateScope, { ui: true }),
  // The engine checks the UI header to open the gateway terminal.
  route("POST", "/gateway/terminal", AuthTerminalOperateScope, { ui: true }),
  // The engine checks the UI header to edit routing hints.
  route("POST", "/gateway/routes", AuthSettingsWriteScope, { ui: true }),
  // The engine checks the UI header to change automatic deadlines.
  route("POST", "/gateway/route/settings", AuthSettingsWriteScope, { ui: true, humanOnly: true }),
  // The engine checks the UI header to override the judge.
  route("POST", "/gateway/route/decide", AuthOrchestrationOperateScope, {
    ui: true, // The engine check named above.
    humanOnly: true,
    timeout: "5 minutes", // Restarts a stopped agent (2 minutes) and waits for its inbox (1 minute).
  }),
  // The engine checks the UI header to hold a pending message.
  route("POST", "/gateway/outbox/hold", AuthOrchestrationOperateScope, { ui: true }),
  // The engine checks the UI header to stop a countdown while the pointer is over the pop-up. It
  // can also end that pause, which no other program may do for the person at the page.
  route("POST", "/gateway/outbox/pause", AuthOrchestrationOperateScope, {
    ui: true, // The engine check named above.
    humanOnly: true,
  }),
  // The engine checks the UI header to approve or reject a message.
  route("POST", "/gateway/outbox/decide", AuthOrchestrationOperateScope, {
    ui: true, // The engine check named above.
    humanOnly: true,
    timeout: "1 minute", // An approved message is sent at once; its sender has 30 seconds.
  }),
  route("GET", "/models", AuthOrchestrationReadScope),
  route("GET", "/world-plan", AuthOrchestrationReadScope),
  route("PUT", "/world-plan", AuthSettingsWriteScope),
  route("PATCH", "/overrides/:id", AuthSettingsWriteScope),
  route("GET", "/act/options", AuthOrchestrationReadScope),
  route("POST", "/act/preview", AuthOrchestrationOperateScope),
  // The agent's CLI has a minute to start or stop the job.
  route("POST", "/act/run", AuthOrchestrationOperateScope, { timeout: "2 minutes" }),
  // Waits for the agent's turn to end (2 minutes), restarts it (2) and checks its mode (1).
  route("POST", "/agents/:id/bypass", AuthOrchestrationOperateScope, { timeout: "6 minutes" }),
  route("POST", "/open/:id", AuthTerminalOperateScope),
  // The engine requires its page header before showing a native folder picker.
  route("POST", "/pick-folder", AuthOrchestrationOperateScope, {
    ui: true, // The engine check named above.
    humanOnly: true,
    timeout: "11 minutes", // The person has 10 minutes to choose.
  }),
  route("GET", "/account", AuthOrchestrationReadScope),
  // A switch to or from the pool waits for the VPN and restarts idle jobs one at a time.
  route("POST", "/account/switch", AuthProvidersManageScope, { timeout: "15 minutes" }),
  // A fresh reading asks Anthropic, then Antigravity's CLI (40 seconds).
  route("GET", "/accounts/usage", AuthOrchestrationReadScope, { timeout: "2 minutes" }),
  // Reads the Keychain and asks Anthropic whose login it is, 10 and 15 seconds each time.
  route("POST", "/accounts/capture", AuthProvidersManageScope, { timeout: "1 minute" }),
  // The engine refuses a free reset without the UI header: spending one is the person's choice.
  route("POST", "/accounts/free-reset", AuthProvidersManageScope, {
    ui: true, // The engine check named above.
    humanOnly: true,
    timeout: "3 minutes", // Reads the usage, spends the reset in Claude Code (1 minute), reads again.
  }),
  // The engine watches a claude.ai reset only for its page: the person was just sent there to spend it.
  route("POST", "/accounts/free-reset-web", AuthProvidersManageScope, {
    ui: true, // The engine check named above.
    humanOnly: true,
  }),
  route("DELETE", "/accounts/:id", AuthProvidersManageScope, { humanOnly: true }),
  route("POST", "/message/preview", AuthOrchestrationOperateScope),
  route("POST", "/message/send", AuthOrchestrationOperateScope),
  route("GET", "/skills", AuthOrchestrationReadScope),
  route("GET", "/helper", AuthOrchestrationReadScope),
  route("POST", "/helper", AuthSettingsWriteScope),
  route("GET", "/term/:id/job", AuthTerminalReadScope),
  route("POST", "/term/:id", AuthTerminalOperateScope),
  route("DELETE", "/term/:id", AuthTerminalOperateScope),
  route("WS", "/term/ws", AuthTerminalOperateScope),
  route("POST", "/term/:id/popout", AuthTerminalOperateScope),
  route("POST", "/termlayout/popout", AuthTerminalOperateScope),
  route("POST", "/term-plain", AuthTerminalOperateScope),
  // The engine opens an observer (a side Claude) only when its page asks: a person's action.
  route("POST", "/observer", AuthTerminalOperateScope, { ui: true, humanOnly: true }),
];

interface CompiledRoute extends EngineRoute {
  readonly pattern: RegExp;
}

export const compileRoutes = (routes: ReadonlyArray<EngineRoute>): ReadonlyArray<CompiledRoute> =>
  routes.map((entry) => {
    if ((entry.method !== "GET" || entry.ui) && isReadScope(entry.scope)) {
      throw new Error(
        `Agentville route ${entry.method} ${entry.path} changes state or acts as the page; give it an operate scope.`,
      );
    }
    // Reads are not Origin-checked, and browsers omit Origin on same-origin ones.
    if (entry.humanOnly && entry.method === "GET") {
      throw new Error(`Agentville route GET ${entry.path} cannot be human-only.`);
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

const matchRoute = (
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

const DESKTOP_SESSION_SUBJECT = "desktop-bootstrap";

/** Session subjects minted on this machine: the desktop shell, the CLI's startup link, dev auth. */
const LOCAL_SESSION_SUBJECTS: ReadonlySet<string> = new Set([
  DESKTOP_SESSION_SUBJECT,
  INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT,
  "reusable-dev-token",
  "reusable-dev-token-child",
]);

const isLoopbackAddress = (address: string) =>
  (NodeNet.isIPv4(address) && address.startsWith("127.")) || address === "::1";

/**
 * Whether a session was bootstrapped on this machine. A startup pairing link can be opened
 * elsewhere, so `administrative-bootstrap` also needs the loopback address recorded at issue.
 */
export const isLocalSession = (subject: string, recordedAddress: string | undefined) =>
  LOCAL_SESSION_SUBJECTS.has(subject) &&
  (subject !== INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT ||
    (recordedAddress !== undefined && isLoopbackAddress(recordedAddress)));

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
const isLocalClientRequest = (request: HttpServerRequest.HttpServerRequest): boolean => {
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

const recordedAddress = Effect.fnUntraced(function* (sessionId: string) {
  const sessions = yield* SessionStore.SessionStore;
  const active = yield* sessions.listActive().pipe(Effect.orElseSucceed(() => []));
  return active.find((entry) => entry.sessionId === sessionId)?.client.ipAddress;
});

/** Authenticates with `scope` and refuses sessions that were not bootstrapped on this machine. */
const authenticateLocal = Effect.fnUntraced(function* (scope: AuthEnvironmentScope) {
  const session = yield* authenticateMediaRequest(scope);
  const address =
    session.subject === INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT
      ? yield* recordedAddress(session.sessionId)
      : undefined;
  return isLocalSession(session.subject, address) ? Option.some(session) : Option.none();
});

const ownOrigin = (request: HttpServerRequest.HttpServerRequest) =>
  Option.map(requestUrl(request), (url) => url.origin);

/**
 * The engine checks Origin against its own, and this proxy overwrites it, so state-changing
 * requests and sockets are checked here: Origin must be T3's own page (this origin or the desktop
 * renderer). `Origin: null` and other local pages fail.
 */
const isAllowedOrigin = (request: HttpServerRequest.HttpServerRequest) => {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  if ((DESKTOP_RENDERER_ORIGINS as ReadonlyArray<string>).includes(origin)) return true;
  return Option.contains(ownOrigin(request), origin);
};

/** Browsers send Origin on every cross-origin write; only bearer and DPoP clients omit it. */
const mayOmitOrigin = (method: ServerAuthSessionMethod) => method !== "browser-session-cookie";

/**
 * Whether the desktop app's main process sent this: its own bearer session, and the secret it gave
 * this server at launch. The app sends it only for its own page (`agentville/humanAction.ts`).
 */
const isDesktopHuman = (
  session: { readonly subject: string; readonly method: ServerAuthSessionMethod },
  presentedHash: Uint8Array,
  secretHash: Uint8Array | undefined,
) =>
  secretHash !== undefined &&
  session.subject === DESKTOP_SESSION_SUBJECT &&
  session.method === "bearer-access-token" &&
  Mac.timingSafeEqual(presentedHash, secretHash);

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

const engineRequestHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  baseUrl: string,
  ui: boolean,
): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  // The engine accepts loopback Host and Origin equal to its own origin; Host follows the URL.
  headers.origin = baseUrl;
  headers[AGENTVILLE_VIA_HEADER] = AGENTVILLE_VIA;
  if (ui) headers["x-agentville-ui"] = "1";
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
  // Redirects are not followed, and the engine's Location must not steer the client.
  "location",
]);

const UPSTREAM_TIMEOUT = "30 seconds";

const engineSearch = (url: URL) => {
  const search = new URLSearchParams(url.search);
  for (const name of T3_QUERY_PARAMS) search.delete(name);
  return search.size > 0 ? `?${search.toString()}` : "";
};

/** An engine may need longer. So after this time we only ask who has its port, again and again. */
const SLOW_READ = "5 seconds";
/** All reads that are open share one answer, so they don't add to the work of a slow engine. */
const SHARED_ANSWER = "2 seconds";

class EnginePortTakenError extends Schema.TaggedError<EnginePortTakenError>()(
  "EnginePortTakenError",
  {},
) {}

const engineDown = () =>
  HttpServerResponse.jsonUnsafe(
    { error: "The Agentville engine is not running or did not answer.", health: "down" },
    { status: 503, headers: { "cache-control": "no-store" } },
  );

const proxyHttp = Effect.fn("AgentvilleProxy.proxyHttp")(function* (
  request: HttpServerRequest.HttpServerRequest,
  upstreamUrl: string,
  headers: Record<string, string>,
  contentSecurityPolicy: string,
  portTaken: Effect.Effect<never, EnginePortTakenError>,
  timeout: Duration.Input = UPSTREAM_TIMEOUT,
) {
  const method = request.method;
  if (!HttpMethod.isHttpMethod(method)) {
    return refuse(405, "Method not allowed");
  }
  const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
  const reads = method === "GET" || method === "HEAD";
  const upstreamRequest = HttpClientRequest.make(method)(upstreamUrl).pipe(
    HttpClientRequest.setHeaders(headers),
    reads
      ? (self) => self
      : HttpClientRequest.bodyStream(request.stream, {
          contentType: request.headers["content-type"],
        }),
  );
  const response = yield* httpClient
    .execute(upstreamRequest)
    .pipe(
      Effect.timeout(timeout),
      reads ? Effect.raceFirst(portTaken) : (self) => self,
      Effect.option,
    );
  if (Option.isNone(response)) return engineDown();
  const responseHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.value.headers)) {
    if (DROPPED_RESPONSE_HEADERS.has(name) || value === undefined) continue;
    responseHeaders[name] = value;
  }
  responseHeaders["cache-control"] = "no-store";
  responseHeaders["x-content-type-options"] = "nosniff";
  responseHeaders["content-security-policy"] = contentSecurityPolicy;
  const { stream } = response.value;
  return HttpServerResponse.stream(reads ? Stream.interruptWhen(stream, portTaken) : stream, {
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

/** The page reads the engine's close code: 1012 is a restart, 1000 "exited" an ended process. */
const closeLike = ({ reason }: Socket.SocketError) =>
  // A lost connection has no code of its own that may be sent on (1005, 1006).
  reason._tag === "SocketCloseError" && reason.code !== 1005 && reason.code !== 1006
    ? new Socket.CloseEvent(reason.code, reason.closeReason)
    : new Socket.CloseEvent(1011);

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
      yield* Effect.raceFirst(
        pumpFrames(upstream, writeToClient),
        pumpFrames(client, writeToUpstream),
      ).pipe(
        // Closing keeps what is still on its way to the page, such as a terminal's exit code.
        Effect.catchTags({ SocketError: (error) => writeToClient.write(closeLike(error)) }),
      );
    }),
  ).pipe(
    Effect.onInterrupt(() => Effect.sync(() => transport.destroy())),
    Effect.ignoreCause,
  );
  return HttpServerResponse.empty();
});

const hasUpgradeHeader = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers.upgrade !== undefined;

/** API responses are data; opened as a page they get an opaque origin and no script. */
const API_CSP = "default-src 'none'; sandbox";
/** Artifacts are agent-written pages: scripts run, but in an opaque origin with no T3 access. */
const ARTIFACT_CSP = "sandbox allow-scripts";

const makeProxyHandler = (
  routes: ReadonlyArray<EngineRoute>,
  humanSecretHash: Uint8Array | undefined,
  portTaken: Effect.Effect<never, EnginePortTakenError>,
) => {
  const compiled = compileRoutes(routes);
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const presentedHash = takeHumanSecretHash(request);
    const url = requestUrl(request);
    if (Option.isNone(url) || !url.value.pathname.startsWith(`${AGENTVILLE_ROUTE_PREFIX}/`)) {
      return refuse(400, "Bad request");
    }
    const enginePath = url.value.pathname.slice(AGENTVILLE_ROUTE_PREFIX.length);
    const upgrade = hasUpgradeHeader(request);
    // Only a GET with `Upgrade: websocket` is a socket; anything else that asks to switch is refused.
    if (
      upgrade &&
      (request.method !== "GET" || request.headers.upgrade?.toLowerCase() !== "websocket")
    ) {
      return refuse(400, "Bad request");
    }
    const match = matchRoute(compiled, request.method, enginePath, upgrade);
    if (match._tag === "NotFound") return refuse(404, "Not found");
    if (match._tag === "MethodNotAllowed") return refuse(405, "Method not allowed");
    if (!isLocalClientRequest(request)) return refuseRemote();
    const writes = upgrade || (request.method !== "GET" && request.method !== "HEAD");
    if (writes && !isAllowedOrigin(request)) return refuse(403, "Cross-origin request refused.");
    const session = yield* authenticateLocal(match.route.scope);
    if (Option.isNone(session)) return refuseRemote();
    const also = match.route.alsoScope;
    if (also && !session.value.scopes.includes(also)) {
      return yield* failEnvironmentScopeRequired(also);
    }
    if (writes && request.headers.origin === undefined && !mayOmitOrigin(session.value.method)) {
      return refuse(403, "Cross-origin request refused.");
    }
    const desktopHuman =
      presentedHash !== undefined && isDesktopHuman(session.value, presentedHash, humanSecretHash);
    if (presentedHash !== undefined && !desktopHuman) return refuse(403, "Not the desktop app.");
    if (
      match.route.humanOnly &&
      !desktopHuman &&
      (session.value.method !== "browser-session-cookie" || request.headers.origin === undefined)
    ) {
      return refuse(403, "Do this in a browser signed in to Agentville Code on this machine.");
    }

    const engine = yield* AgentvilleEngine.AgentvilleEngine;
    const headers = engineRequestHeaders(request, engine.baseUrl, match.route.ui === true);
    const upstreamUrl = `${engine.baseUrl}/api${enginePath}${engineSearch(url.value)}`;
    if (!upgrade) {
      return yield* proxyHttp(
        request,
        upstreamUrl,
        headers,
        API_CSP,
        portTaken,
        match.route.timeout,
      );
    }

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

/** Pages ask for the status every few seconds; the system is asked less often. */
const PORT_HOLDER_TTL = "30 seconds";

/** An engine can't say that its port is taken, because it would say so on that port. */
const makeWithPortHolder = Effect.fnUntraced(function* (baseUrl: string) {
  const port = Number(new URL(baseUrl).port || 80);
  const { find, isEngine } = yield* PortHolder.PortHolders;
  const findRarely = yield* Effect.cachedWithTTL(find(port), PORT_HOLDER_TTL);
  return Effect.fnUntraced(function* (status: EngineStatus) {
    if (status.engine !== null || status.health === "ok") return status;
    const holder = yield* findRarely;
    if (holder === null && status.health === "down") return status;
    // Our own engine, starting or too busy to answer, is not another program.
    if (yield* isEngine(port, holder)) return status;
    return {
      ...status,
      portHolder: { port, name: holder?.name ?? null, pid: holder?.pid ?? null },
    } satisfies EngineStatus;
  });
});

/**
 * Fails once another program is known to have the engine's port. Such a program can hold a request
 * for ever, and a browser opens only six connections to us: then not even `_status` gets through.
 */
const untilPortTaken = Effect.fn("AgentvilleProxy.untilPortTaken")(function* (
  status: Effect.Effect<EngineStatus>,
) {
  while (true) {
    yield* Effect.sleep(SLOW_READ);
    if ((yield* status).portHolder) return yield* new EnginePortTakenError();
  }
});

const statusHandler = Effect.fn("agentville.status")(function* (
  withPortHolder: (status: EngineStatus) => Effect.Effect<EngineStatus>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!isLocalClientRequest(request)) return refuseRemote();
  const session = yield* authenticateLocal(AuthOrchestrationReadScope);
  if (Option.isNone(session)) return refuseRemote();
  const engine = yield* AgentvilleEngine.AgentvilleEngine;
  const status = yield* withPortHolder(yield* engine.status);
  return HttpServerResponse.jsonUnsafe(status, { headers: { "cache-control": "no-store" } });
});

const artifactHandler = Effect.fnUntraced(function* (
  portTaken: Effect.Effect<never, EnginePortTakenError>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (Option.isNone(url) || !url.value.pathname.startsWith(`${ARTIFACT_VIEW_PREFIX}/`)) {
    return refuse(400, "Bad request");
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return refuse(405, "Method not allowed");
  }
  if (!isLocalClientRequest(request)) return refuseRemote();
  // An artifact is agent-written and knows its own address: a ticket there would open all the others.
  if (url.value.searchParams.has("wsTicket")) return refuse(401, "An artifact takes no ticket.");
  const session = yield* authenticateLocal(AuthOrchestrationReadScope);
  if (Option.isNone(session)) return refuseRemote();
  const engine = yield* AgentvilleEngine.AgentvilleEngine;
  const upstreamUrl = `${engine.baseUrl}${url.value.pathname}${engineSearch(url.value)}`;
  return yield* proxyHttp(
    request,
    upstreamUrl,
    engineRequestHeaders(request, engine.baseUrl, false),
    ARTIFACT_CSP,
    portTaken,
  );
});

/**
 * Handlers take their services from the serving context, so the engine is captured when the layer
 * is built and provided to each handler; the server root never has to provide it.
 */
export const routesLayer = Layer.unwrap(
  Effect.gen(function* () {
    const engine = yield* AgentvilleEngine.AgentvilleEngine;
    const { desktopHumanSecretHash } = yield* ServerConfig.ServerConfig;
    const httpClient = yield* HttpClient.HttpClient;
    const withEngine = <A, E, R>(handler: Effect.Effect<A, E, R>) =>
      handler.pipe(
        Effect.provideService(AgentvilleEngine.AgentvilleEngine, engine),
        Effect.provideService(HttpClient.HttpClient, httpClient),
      );
    const withPortHolder = yield* makeWithPortHolder(engine.baseUrl);
    const portTaken = untilPortTaken(
      yield* Effect.cachedWithTTL(Effect.flatMap(engine.status, withPortHolder), SHARED_ANSWER),
    );
    return Layer.mergeAll(
      HttpRouter.add("GET", AGENTVILLE_STATUS_PATH, withEngine(statusHandler(withPortHolder))),
      HttpRouter.add(
        "*",
        `${AGENTVILLE_ROUTE_PREFIX}/*`,
        withEngine(makeProxyHandler(ENGINE_ROUTES, desktopHumanSecretHash, portTaken)),
      ),
      HttpRouter.add("*", `${ARTIFACT_VIEW_PREFIX}/*`, withEngine(artifactHandler(portTaken))),
    );
  }),
  // Not the server's fetch: that gives up after 5 minutes without an answer, whatever `timeout`
  // says. This client follows no redirects either, so the engine's never leave the machine.
).pipe(Layer.provide(NodeHttpClient.layerUndici));
