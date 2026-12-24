// oxlint-disable effecttsgo/node-builtin-import -- a real fake engine (node:http) and a source scan of this folder.
import { expect, it } from "@effect/vitest";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  AuthPreviewOperateScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import {
  AGENTVILLE_HUMAN_ACTIONS,
  AGENTVILLE_HUMAN_HEADER,
} from "@t3tools/shared/agentvilleHumanActions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { lsofPortHolderCommand } from "@t3tools/shared/portHolder";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  browserApiCorsAllowedHeaders,
  browserApiCorsAllowedMethods,
  browserApiCorsExposedHeaders,
  DESKTOP_RENDERER_ORIGINS,
} from "../httpCors.ts";
import { stripDesktopOriginHeaders } from "../../../desktop/src/window/RemoteRequestHeaders.ts";
import * as AgentvilleProxy from "./AgentvilleProxy.ts";
import { parseEngineBaseUrl } from "./config.ts";
import { ALL_SCOPES, makeProxyFixture } from "../../testkit/AgentvilleProxyFixture.ts";

interface SeenRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}

const RUNNING_ENGINE = {
  engine: "agentville",
  state: "running",
  version: "0.0.0-test",
  apiVersion: 1,
  owner: "agentville",
  pid: 1,
  port: 5275,
  startedAt: 1,
  features: ["engine-info"],
};

interface FakeEngineOptions {
  /** What `/api/engine` answers: a JSON body, or raw text for "some other program". */
  readonly engineInfo?: unknown;
  readonly engineText?: string;
  readonly engineStatus?: number;
  /** `/api/engine` never answers. */
  readonly engineSilent?: boolean;
  /** Everything else is answered only then. */
  readonly answersAfter?: Promise<void>;
  readonly onAsked?: () => void;
}

const startFakeEngine = (options: FakeEngineOptions = {}) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{
          readonly origin: string;
          readonly seen: Array<SeenRequest>;
          readonly upgrades: Array<SeenRequest>;
          readonly server: NodeHttp.Server;
          readonly wss: NodeWS.WebSocketServer;
        }>((resolve) => {
          const seen: Array<SeenRequest> = [];
          const upgrades: Array<SeenRequest> = [];
          const wss = new NodeWS.WebSocketServer({ noServer: true });
          const server = NodeHttp.createServer((req, res) => {
            const chunks: Array<Buffer> = [];
            req.on("data", (chunk: Buffer) => chunks.push(chunk));
            req.on("end", () => {
              const body = Buffer.concat(chunks).toString("utf8");
              seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
              if (req.url === "/api/engine") {
                options.onAsked?.();
                if (options.engineSilent) return;
                if (options.engineText !== undefined) {
                  res.writeHead(options.engineStatus ?? 200, { "content-type": "text/html" });
                  res.end(options.engineText);
                  return;
                }
                res.writeHead(options.engineStatus ?? 200, { "content-type": "application/json" });
                res.end(JSON.stringify(options.engineInfo ?? RUNNING_ENGINE));
                return;
              }
              if (req.url?.includes("redirect=1")) {
                res.writeHead(302, { location: "http://example.invalid/elsewhere" });
                res.end();
                return;
              }
              if (req.url?.startsWith("/artifact-view/")) {
                res.writeHead(200, {
                  "content-type": "text/html",
                  "content-security-policy": "sandbox allow-scripts allow-popups allow-forms",
                });
                res.end("<p>artifact</p>");
                return;
              }
              const answer = () => {
                res.writeHead(200, {
                  "content-type": "application/json",
                  "set-cookie": "engine=1",
                  "clear-site-data": '"*"',
                  "access-control-allow-origin": "*",
                });
                res.end(JSON.stringify({ ok: true, path: req.url }));
              };
              if (options.answersAfter) void options.answersAfter.then(answer);
              else answer();
            });
          });
          server.on("upgrade", (req, socket, head) => {
            upgrades.push({ method: req.method!, url: req.url!, headers: req.headers, body: "" });
            wss.handleUpgrade(req, socket, head, (ws) => {
              ws.send("hello");
              ws.on("message", (data, binary) => {
                if (String(data) === "restart") return ws.close(1012);
                if (String(data) === "crash") return ws.terminate();
                if (String(data) !== "exit") return ws.send(data, { binary });
                for (let sent = 0; sent < 128; sent++) ws.send(Buffer.alloc(65_536, 46));
                ws.send('{"type":"exit","code":7}');
                ws.close(1000, "exited");
              });
            });
          });
          server.listen(0, "127.0.0.1", () => {
            const address = server.address() as NodeNet.AddressInfo;
            resolve({ origin: `http://127.0.0.1:${address.port}`, seen, upgrades, server, wss });
          });
        }),
    ),
    ({ server, wss }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            for (const client of wss.clients) client.terminate();
            wss.close();
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      ),
  );

/** A loopback port with nothing listening on it. */
const closedPort = () =>
  new Promise<number>((resolve) => {
    const probe = NodeNet.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as NodeNet.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const isListening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = NodeNet.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

const makeFixture = Effect.fn("makeFixture")(function* (
  options: FakeEngineOptions &
    NonNullable<Parameters<typeof makeProxyFixture>[1]> & { readonly engineUrl?: string } = {},
) {
  const engine = yield* startFakeEngine(options);
  return { engine, ...(yield* makeProxyFixture(options.engineUrl ?? engine.origin, options)) };
});

it.live("strips client credentials and x-agentville-* headers and sets the engine's origin", () =>
  Effect.gen(function* () {
    const { engine, auth, issue, send } = yield* makeFixture();
    const session = yield* issue([AuthOrchestrationReadScope]);
    const { ticket } = yield* auth.issueWebSocketTicket(session, { use: "media" });
    const wsTicket = encodeURIComponent(Redacted.value(ticket));
    const response = yield* send(`/api/agentville/agents?x=1&wsTicket=${wsTicket}&dpop=proof`, {
      token: session.token,
      headers: {
        cookie: "agentville_code_session=abc; other=1",
        dpop: "proof",
        "x-agentville-ui": "1",
        "x-agentville-bridge-token": "stolen",
        "x-forwarded-proto": "https",
        "sec-fetch-site": "same-origin",
        origin: "http://localhost:3773",
        accept: "application/json",
      },
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, path: "/api/agents?x=1" });

    const seen = engine.seen.at(-1)!;
    expect(seen.url).toBe("/api/agents?x=1");
    expect(seen.headers.host).toBe(new URL(engine.origin).host);
    expect(seen.headers.origin).toBe(engine.origin);
    expect(seen.headers.accept).toBe("application/json");
    expect(seen.headers["x-agentville-via"]).toBe("agentville-code");
    for (const name of [
      "cookie",
      "authorization",
      "dpop",
      "x-agentville-ui",
      "x-agentville-bridge-token",
      "x-forwarded-proto",
      "sec-fetch-site",
    ]) {
      expect(seen.headers[name], name).toBeUndefined();
    }

    // Engine cookies and CORS grants never reach T3's origin.
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.headers["clear-site-data"]).toBeUndefined();
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    expect(response.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
  }),
);

it.live("forwards the body of an operate route without X-Agentville-UI", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    const session = yield* issue([AuthTerminalOperateScope]);
    const response = yield* send("/api/agentville/term/agent-1", {
      method: "POST",
      token: session.token,
      headers: { "content-type": "application/json", "x-agentville-ui": "0" },
      body: JSON.stringify({ cols: 80, rows: 24 }),
    });
    expect(response.status).toBe(200);
    const seen = engine.seen.at(-1)!;
    expect(seen.method).toBe("POST");
    expect(seen.url).toBe("/api/term/agent-1");
    // Terminal routes do not opt in: the engine's terminal handlers never read the header.
    expect(seen.headers["x-agentville-ui"]).toBeUndefined();
    expect(seen.headers.origin).toBe(engine.origin);
    expect(seen.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(seen.body)).toEqual({ cols: 80, rows: 24 });
  }),
);

it.live("sends X-Agentville-UI to the observer route but not to a layout popout", () =>
  Effect.gen(function* () {
    const { engine, issueBrowser, cookie, send, port } = yield* makeFixture();
    const session = yield* issueBrowser([AuthTerminalOperateScope]);
    const post = (path: string, body: unknown) =>
      send(path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: cookie(session.token),
          origin: `http://127.0.0.1:${port}`,
        },
        body: JSON.stringify(body),
      });

    expect((yield* post("/api/agentville/termlayout/popout", { ids: ["a1", "a2"] })).status).toBe(
      200,
    );
    const popout = engine.seen.at(-1)!;
    expect(popout.url).toBe("/api/termlayout/popout");
    expect(popout.headers["x-agentville-ui"]).toBeUndefined();
    expect(JSON.parse(popout.body)).toEqual({ ids: ["a1", "a2"] });

    expect((yield* post("/api/agentville/observer", { id: "a1" })).status).toBe(200);
    const observer = engine.seen.at(-1)!;
    expect(observer.url).toBe("/api/observer");
    expect(observer.headers["x-agentville-ui"]).toBe("1");
  }),
);

const MATRIX: ReadonlyArray<{
  readonly method: string;
  readonly path: string;
  readonly scope: AuthEnvironmentScope;
  readonly ui: boolean;
  readonly alsoScope?: AuthEnvironmentScope;
}> = [
  { method: "GET", path: "/engine", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/agents", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/artifacts", scope: AuthOrchestrationReadScope, ui: false },
  { method: "POST", path: "/browser/open/ack", scope: AuthPreviewOperateScope, ui: true },
  { method: "POST", path: "/account/undo", scope: AuthProvidersManageScope, ui: false },
  { method: "PATCH", path: "/accounts/abcdefgh", scope: AuthProvidersManageScope, ui: false },
  { method: "GET", path: "/spend", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/usage-pause", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/network", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/vpn", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/sub-limit", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/switch-compact", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/pool-pressure", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/acted-stops", scope: AuthOrchestrationReadScope, ui: false },
  { method: "POST", path: "/autoswitch", scope: AuthProvidersManageScope, ui: false },
  { method: "POST", path: "/usage-pause", scope: AuthSettingsWriteScope, ui: false },
  { method: "POST", path: "/network/work", scope: AuthProvidersManageScope, ui: false },
  { method: "POST", path: "/vpn/setup", scope: AuthSettingsWriteScope, ui: false },
  { method: "POST", path: "/vpn/enabled", scope: AuthSettingsWriteScope, ui: false },
  { method: "POST", path: "/sub-limit", scope: AuthSettingsWriteScope, ui: false },
  { method: "POST", path: "/switch-compact", scope: AuthSettingsWriteScope, ui: false },
  { method: "GET", path: "/models", scope: AuthOrchestrationReadScope, ui: false },
  { method: "HEAD", path: "/agents", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/search", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/providers", scope: AuthOrchestrationReadScope, ui: false },
  { method: "PUT", path: "/providers/settings", scope: AuthSettingsWriteScope, ui: true },
  { method: "GET", path: "/accounts", scope: AuthProvidersManageScope, ui: false },
  { method: "POST", path: "/accounts/add/start", scope: AuthProvidersManageScope, ui: true },
  { method: "POST", path: "/accounts/add/finish", scope: AuthProvidersManageScope, ui: false },
  { method: "POST", path: "/accounts/add/cancel", scope: AuthProvidersManageScope, ui: false },
  { method: "GET", path: "/handoffs", scope: AuthOrchestrationReadScope, ui: false },
  {
    method: "POST",
    path: "/handoffs/0123456789abcdef/approve",
    scope: AuthOrchestrationOperateScope,
    ui: false,
  },
  {
    method: "POST",
    path: "/handoffs/0123456789abcdef/retry",
    scope: AuthOrchestrationOperateScope,
    ui: false,
  },
  {
    method: "POST",
    path: "/handoffs/0123456789abcdef/dismiss",
    scope: AuthOrchestrationOperateScope,
    ui: false,
  },
  {
    method: "POST",
    path: "/handoffs/0123456789abcdef/undo",
    scope: AuthOrchestrationOperateScope,
    ui: false,
  },
  { method: "GET", path: "/gateway/status", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/gateway/routes", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/gateway/outbox", scope: AuthOrchestrationOperateScope, ui: true },
  { method: "POST", path: "/gateway/terminal", scope: AuthTerminalOperateScope, ui: true },
  { method: "POST", path: "/gateway/routes", scope: AuthSettingsWriteScope, ui: true },
  { method: "POST", path: "/gateway/route/settings", scope: AuthSettingsWriteScope, ui: true },
  { method: "POST", path: "/gateway/route/decide", scope: AuthOrchestrationOperateScope, ui: true },
  { method: "POST", path: "/gateway/outbox/hold", scope: AuthOrchestrationOperateScope, ui: true },
  { method: "POST", path: "/gateway/outbox/pause", scope: AuthOrchestrationOperateScope, ui: true },
  {
    method: "POST",
    path: "/gateway/outbox/decide",
    scope: AuthOrchestrationOperateScope,
    ui: true,
  },
  { method: "GET", path: "/world-plan", scope: AuthOrchestrationReadScope, ui: false },
  { method: "PUT", path: "/world-plan", scope: AuthSettingsWriteScope, ui: false },
  { method: "PATCH", path: "/overrides/a1", scope: AuthSettingsWriteScope, ui: false },
  { method: "GET", path: "/act/options", scope: AuthOrchestrationReadScope, ui: false },
  { method: "POST", path: "/act/preview", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/act/run", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/agents/a1/bypass", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/open/a1", scope: AuthTerminalOperateScope, ui: false },
  { method: "POST", path: "/pick-folder", scope: AuthOrchestrationOperateScope, ui: true },
  { method: "GET", path: "/account", scope: AuthOrchestrationReadScope, ui: false },
  { method: "POST", path: "/account/switch", scope: AuthProvidersManageScope, ui: false },
  { method: "GET", path: "/accounts/usage", scope: AuthOrchestrationReadScope, ui: false },
  { method: "POST", path: "/accounts/capture", scope: AuthProvidersManageScope, ui: false },
  { method: "POST", path: "/accounts/free-reset", scope: AuthProvidersManageScope, ui: true },
  { method: "POST", path: "/accounts/free-reset-web", scope: AuthProvidersManageScope, ui: true },
  { method: "DELETE", path: "/accounts/acct-1", scope: AuthProvidersManageScope, ui: false },
  { method: "POST", path: "/message/preview", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/message/send", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/notify/clear", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "GET", path: "/term/a1/job", scope: AuthTerminalReadScope, ui: false },
  { method: "POST", path: "/term/a1", scope: AuthTerminalOperateScope, ui: false },
  { method: "DELETE", path: "/term/a1", scope: AuthTerminalOperateScope, ui: false },
  { method: "POST", path: "/term/a1/popout", scope: AuthTerminalOperateScope, ui: false },
  { method: "POST", path: "/termlayout/popout", scope: AuthTerminalOperateScope, ui: false },
  { method: "POST", path: "/term-plain", scope: AuthTerminalOperateScope, ui: false },
  { method: "POST", path: "/observer", scope: AuthTerminalOperateScope, ui: true },
  { method: "POST", path: "/broadcast/preview", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/broadcast/send", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/fleet/preview", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "POST", path: "/fleet/send", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "GET", path: "/restore", scope: AuthOrchestrationReadScope, ui: false },
  {
    method: "POST",
    path: "/restore/preview",
    scope: AuthTerminalOperateScope,
    alsoScope: AuthOrchestrationOperateScope,
    ui: false,
  },
  {
    method: "POST",
    path: "/restore/run",
    scope: AuthTerminalOperateScope,
    alsoScope: AuthOrchestrationOperateScope,
    ui: false,
  },
  { method: "POST", path: "/restore/dismiss", scope: AuthOrchestrationOperateScope, ui: false },
  { method: "GET", path: "/skills", scope: AuthOrchestrationReadScope, ui: false },
  { method: "GET", path: "/helper", scope: AuthOrchestrationReadScope, ui: false },
  { method: "POST", path: "/helper", scope: AuthSettingsWriteScope, ui: false },
];

/** The socket routes, which `MATRIX` cannot send as plain requests. */
const SOCKET_MATRIX: ReadonlyArray<{
  readonly method: "WS";
  readonly path: string;
  readonly query: string;
  readonly scope: AuthEnvironmentScope;
}> = [
  {
    method: "WS",
    path: "/browsers/live",
    query: "?browser=a&target=b",
    scope: AuthPreviewOperateScope,
  },
  { method: "WS", path: "/term/ws", query: "?ticket=t", scope: AuthTerminalOperateScope },
];

it("has a scope case for every route", () => {
  const cases = [...MATRIX, ...SOCKET_MATRIX];
  const uncovered = AgentvilleProxy.compileRoutes(AgentvilleProxy.ENGINE_ROUTES).filter(
    (route) =>
      !cases.some((entry) => entry.method === route.method && route.pattern.test(entry.path)),
  );
  expect(uncovered.map((route) => `${route.method} ${route.path}`)).toEqual([]);
});

it.live("opens each socket route only with its own scope", () =>
  Effect.gen(function* () {
    const { engine, issueBrowser, cookie, port } = yield* makeFixture();
    for (const { path, query, scope } of SOCKET_MATRIX) {
      const open = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
        Effect.gen(function* () {
          const session = yield* issueBrowser(scopes);
          return yield* openNodeSocket(`ws://127.0.0.1:${port}/api/agentville${path}${query}`, {
            cookie: cookie(session.token),
            origin: `http://127.0.0.1:${port}`,
          });
        });
      const before = engine.upgrades.length;
      const denied = yield* open(ALL_SCOPES.filter((other) => other !== scope));
      expect(denied, `${path} without ${scope}`).toEqual({ opened: false, status: 403 });
      expect(engine.upgrades.length, "a refused socket never reaches the engine").toBe(before);
      expect(yield* open([scope]), `${path} with ${scope}`).toEqual({ opened: true });
    }
  }),
);

it.live("each route needs exactly its own scope; only opted-in routes get the UI header", () =>
  Effect.gen(function* () {
    const { engine, issue, issueBrowser, cookie, send, port } = yield* makeFixture();
    for (const entry of MATRIX) {
      const others = yield* issue(ALL_SCOPES.filter((scope) => scope !== entry.scope));
      const before = engine.seen.length;
      const denied = yield* send(`/api/agentville${entry.path}`, {
        method: entry.method,
        token: others.token,
      });
      expect(denied.status, `${entry.method} ${entry.path} without ${entry.scope}`).toBe(403);
      expect(engine.seen.length, "a refused request never reaches the engine").toBe(before);

      const humanOnly = AgentvilleProxy.compileRoutes(AgentvilleProxy.ENGINE_ROUTES).some(
        (route) =>
          route.humanOnly && route.method === entry.method && route.pattern.test(entry.path),
      );
      const scopes = [entry.scope, ...(entry.alsoScope ? [entry.alsoScope] : [])];
      const allowed = yield* send(`/api/agentville${entry.path}`, {
        method: entry.method,
        ...(humanOnly
          ? {
              headers: {
                cookie: cookie((yield* issueBrowser(scopes)).token),
                origin: `http://127.0.0.1:${port}`,
              },
            }
          : { token: (yield* issue(scopes)).token }),
      });
      expect(allowed.status, `${entry.method} ${entry.path} with ${entry.scope}`).toBe(200);
      const seen = engine.seen.at(-1)!;
      expect(seen.headers["x-agentville-ui"], `${entry.method} ${entry.path}`).toBe(
        entry.ui ? "1" : undefined,
      );
    }
  }),
);

it.live("refuses a restore to a session that may run terminals but not message agents", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    for (const scope of [AuthTerminalOperateScope, AuthOrchestrationOperateScope]) {
      const session = yield* issue([scope]);
      for (const path of ["/api/agentville/restore/preview", "/api/agentville/restore/run"]) {
        const response = yield* send(path, { method: "POST", token: session.token });
        expect(response.status, `${path} with only ${scope}`).toBe(403);
      }
    }
    expect(engine.seen.length).toBe(0);
  }),
);

it.live("refuses unlisted routes, wrong methods and missing credentials before the engine", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    const session = yield* issue(ALL_SCOPES);
    const before = engine.seen.length;
    for (const path of [
      "/api/agentville/engine/release",
      "/api/agentville/unlisted",
      "/api/agentville/accounts/unknown/extra",
      "/api/agentville/term/a1/popout/extra",
      "/api/agentville/../agents",
      "/api/agentville/%2e%2e/engine",
      "/api/agentville/agents/",
    ]) {
      const response = yield* send(path, { method: "POST", token: session.token });
      expect([400, 404], path).toContain(response.status);
    }
    expect(
      (yield* send("/api/agentville/agents", { method: "POST", token: session.token })).status,
    ).toBe(405);
    expect(
      (yield* send("/api/agentville/engine", { method: "DELETE", token: session.token })).status,
    ).toBe(405);
    // A listed path with another method, and not swallowed by `/term/:id`.
    for (const method of ["GET", "DELETE"]) {
      expect(
        (yield* send("/api/agentville/term/a1/popout", { method, token: session.token })).status,
        method,
      ).toBe(405);
    }
    expect((yield* send("/api/agentville/agents")).status).toBe(401);
    expect(engine.seen.length).toBe(before);
  }),
);

/** `ui: true` entries in a route table source with no `//` reason on the line or the line above. */
const uiEntriesWithoutReason = (source: string) => {
  const lines = source.split("\n");
  return lines.filter(
    (line, index) =>
      /ui:\s*true/.test(line) && !line.includes("//") && !lines[index - 1]?.trim().startsWith("//"),
  );
};

it("sends X-Agentville-UI only from table entries that explain why", () => {
  const source = NodeFS.readFileSync(
    NodePath.join(import.meta.dirname, "AgentvilleProxy.ts"),
    "utf8",
  );
  const table = source.slice(
    source.indexOf("export const ENGINE_ROUTES"),
    source.indexOf("];", source.indexOf("export const ENGINE_ROUTES")),
  );
  expect(table).toContain("route(");
  expect(uiEntriesWithoutReason(table)).toEqual([]);
  // The check itself: an unexplained opt-in fails, an explained one passes.
  expect(
    uiEntriesWithoutReason('  route("POST", "/observer", AuthTerminalOperateScope, { ui: true }),'),
  ).toHaveLength(1);
  expect(
    uiEntriesWithoutReason(
      '  // The engine opens observers only for its page.\n  route("POST", "/observer", AuthTerminalOperateScope, { ui: true }),',
    ),
  ).toEqual([]);
  // Every route that may act as the engine's own page. A new one must be added here on purpose.
  expect(
    AgentvilleProxy.ENGINE_ROUTES.filter((entry) => entry.ui)
      .map((entry) => `${entry.method} ${entry.path}`)
      .toSorted(),
  ).toEqual([
    "GET /gateway/outbox",
    "POST /accounts/add/start",
    "POST /accounts/free-reset",
    "POST /accounts/free-reset-web",
    "POST /browser/open/ack",
    "POST /gateway/outbox/decide",
    "POST /gateway/outbox/hold",
    "POST /gateway/outbox/pause",
    "POST /gateway/route/decide",
    "POST /gateway/route/settings",
    "POST /gateway/routes",
    "POST /gateway/terminal",
    "POST /observer",
    "POST /pick-folder",
    "PUT /providers/settings",
  ]);
});

it("waits longer than the engine does on every route that may outlast the default", () => {
  // Each engine wait is written beside its entry in ENGINE_ROUTES.
  expect(
    AgentvilleProxy.ENGINE_ROUTES.filter((entry) => entry.timeout)
      .map((entry) => `${entry.method} ${entry.path} ${String(entry.timeout)}`)
      .sort(),
  ).toEqual([
    "GET /accounts/usage 2 minutes",
    "POST /account/switch 15 minutes",
    "POST /accounts/add/finish 1 minute",
    "POST /accounts/capture 1 minute",
    "POST /accounts/free-reset 3 minutes",
    "POST /act/run 2 minutes",
    "POST /agents/:id/bypass 6 minutes",
    "POST /gateway/outbox/decide 1 minute",
    "POST /gateway/route/decide 5 minutes",
    "POST /handoffs/:id/undo 15 minutes",
    "POST /pick-folder 11 minutes",
    "POST /restore/run 15 minutes",
    "POST /vpn/enabled 1 minute",
    "POST /vpn/setup 1 minute",
  ]);
});

it("rejects a table entry that changes state with a read scope", () => {
  expect(() =>
    AgentvilleProxy.compileRoutes([
      { method: "POST", path: "/accounts/switch", scope: AuthOrchestrationReadScope },
    ]),
  ).toThrow(/operate scope/);
  expect(() =>
    AgentvilleProxy.compileRoutes([
      { method: "WS", path: "/term/ws", scope: AuthTerminalReadScope },
    ]),
  ).toThrow(/operate scope/);
  expect(() =>
    AgentvilleProxy.compileRoutes([
      { method: "GET", path: "/agents", scope: AuthOrchestrationReadScope, ui: true },
    ]),
  ).toThrow(/operate scope/);
});

it.live("refuses remote clients even when they arrive over loopback", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    const session = yield* issue(ALL_SCOPES);
    const before = engine.seen.length;
    const remote: ReadonlyArray<Record<string, string>> = [
      // Tailscale Serve appends the tailnet client.
      { "x-forwarded-for": "100.101.102.103" },
      { "x-forwarded-for": "127.0.0.1, 192.168.1.20" },
      // Cloudflare tunnels look like loopback with no forwarded address.
      { "cf-ray": "abc123-LAX" },
      { forwarded: "for=192.0.2.60" },
      // A dev server proxying a LAN client keeps the Host that client dialed.
      { host: "192.168.1.5:5733" },
      { host: "my-mac.tailnet.ts.net" },
      { host: "localhost:5733", "x-forwarded-host": "my-mac.tailnet.ts.net" },
    ];
    for (const headers of remote) {
      for (const path of [
        "/api/agentville/agents",
        "/api/agentville/_status",
        "/artifact-view/a/index.html",
      ]) {
        const response = yield* send(path, { token: session.token, headers });
        expect(response.status, `${path} ${JSON.stringify(headers)}`).toBe(403);
      }
    }
    expect(engine.seen.length).toBe(before);
  }),
);

it.live("refuses sessions that were not bootstrapped on this machine", () =>
  Effect.gen(function* () {
    const { engine, issue, issueBrowser, cookie, send } = yield* makeFixture();
    const before = engine.seen.length;
    for (const subject of [
      "one-time-token",
      "cloud-connect",
      "cli-issued-session",
      "peer-link:read",
    ]) {
      const session = yield* issue(ALL_SCOPES, subject);
      const response = yield* send("/api/agentville/agents", { token: session.token });
      expect(response.status, subject).toBe(403);
    }
    // MCP client tokens are refused by T3's own auth (401) before the proxy looks at them.
    const mcp = yield* issue(ALL_SCOPES, "mcp-client");
    expect((yield* send("/api/agentville/agents", { token: mcp.token })).status).toBe(401);
    expect(engine.seen.length).toBe(before);
    const desktop = yield* issue([AuthOrchestrationReadScope], "desktop-bootstrap");
    expect((yield* send("/api/agentville/agents", { token: desktop.token })).status).toBe(200);
    // A startup link counts only when it was opened on this machine.
    for (const [ipAddress, status] of [
      ["127.0.0.1", 200],
      ["::1", 200],
      ["192.168.1.9", 403],
      [undefined, 403],
    ] as const) {
      const session = yield* issueBrowser(
        [AuthOrchestrationReadScope],
        "administrative-bootstrap",
        ipAddress,
      );
      const response = yield* send("/api/agentville/agents", {
        headers: { cookie: cookie(session.token) },
      });
      expect(response.status, String(ipAddress)).toBe(status);
    }
  }),
);

it.live("checks Origin on writes and sockets, since the engine only sees the proxy's", () =>
  Effect.gen(function* () {
    const { engine, issue, issueBrowser, cookie, send, port } = yield* makeFixture();
    const browser = yield* issueBrowser([AuthTerminalOperateScope]);
    const bearer = yield* issue([AuthTerminalOperateScope]);
    const before = engine.seen.length;
    const post = (headers: Record<string, string>, token?: string) =>
      send("/api/agentville/term/a1", { method: "POST", ...(token ? { token } : {}), headers });

    // Another local page (same site, other port) and opaque origins are refused.
    expect(
      (yield* post({ cookie: cookie(browser.token), origin: "http://localhost:3000" })).status,
    ).toBe(403);
    expect((yield* post({ cookie: cookie(browser.token), origin: "null" })).status).toBe(403);
    expect((yield* post({ origin: "http://localhost:3000" }, bearer.token)).status).toBe(403);
    // A browser session must say where it comes from; a bearer client may not.
    expect((yield* post({ cookie: cookie(browser.token) })).status).toBe(403);
    expect(engine.seen.length).toBe(before);

    expect((yield* post({}, bearer.token)).status).toBe(200);
    const own = `http://127.0.0.1:${port}`;
    expect((yield* post({ cookie: cookie(browser.token), origin: own })).status).toBe(200);
    for (const origin of DESKTOP_RENDERER_ORIGINS) {
      expect((yield* post({ cookie: cookie(browser.token), origin })).status, origin).toBe(200);
    }
    // Reads are not origin-checked here; T3's cookie auth already refuses foreign origins.
    expect(engine.seen.at(-1)!.headers.origin).toBe(engine.origin);
  }),
);

it.live("lets only a browser session with an Origin make human-only decisions", () =>
  Effect.gen(function* () {
    const { engine, issue, issueBrowser, cookie, send, port } = yield* makeFixture();
    const scopes = [
      AuthOrchestrationOperateScope,
      AuthSettingsWriteScope,
      AuthProvidersManageScope,
      AuthTerminalOperateScope,
    ];
    const browser = yield* issueBrowser(scopes);
    const bearer = yield* issue(scopes);
    const own = `http://127.0.0.1:${port}`;
    const humanOnly = AgentvilleProxy.ENGINE_ROUTES.filter((entry) => entry.humanOnly);
    expect(humanOnly.map((entry) => `${entry.method} ${entry.path}`).toSorted()).toEqual([
      "DELETE /accounts/:id",
      "PATCH /accounts/:id",
      "POST /accounts/add/start",
      "POST /accounts/free-reset",
      "POST /accounts/free-reset-web",
      "POST /gateway/outbox/decide",
      "POST /gateway/outbox/pause",
      "POST /gateway/route/decide",
      "POST /gateway/route/settings",
      "POST /observer",
      "POST /pick-folder",
      "PUT /providers/settings",
    ]);
    for (const { path, method } of humanOnly) {
      const post = (headers: Record<string, string>, token?: string) =>
        send(`/api/agentville${path}`, {
          method,
          ...(token ? { token } : {}),
          headers,
        });
      const before = engine.seen.length;
      expect((yield* post({}, bearer.token)).status, `${path} bearer`).toBe(403);
      expect((yield* post({ origin: own }, bearer.token)).status, `${path} bearer`).toBe(403);
      expect((yield* post({ cookie: cookie(browser.token) })).status, `${path} no Origin`).toBe(
        403,
      );
      expect(engine.seen.length, "a refused decision never reaches the engine").toBe(before);
      expect((yield* post({ cookie: cookie(browser.token), origin: own })).status, path).toBe(200);
    }
  }),
);

const HUMAN_SECRET = "5e".repeat(32);
const HUMAN_SCOPES = [
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
  AuthTerminalOperateScope,
];

it("gives the desktop app exactly the human-only routes", () => {
  const listed = (entry: { readonly method: string; readonly path: string }) =>
    `${entry.method} ${entry.path}`;
  expect(AGENTVILLE_HUMAN_ACTIONS.map(listed).toSorted()).toEqual(
    AgentvilleProxy.ENGINE_ROUTES.filter((entry) => entry.humanOnly)
      .map(listed)
      .toSorted(),
  );
});

it.live("lets the desktop app's main process make human-only decisions with its secret", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture({ humanSecret: HUMAN_SECRET });
    const { token } = yield* issue(HUMAN_SCOPES);
    for (const { method, path } of AgentvilleProxy.ENGINE_ROUTES.filter((e) => e.humanOnly)) {
      const ask = (headers: Record<string, string>) =>
        send(`/api/agentville${path}`, { method, token, headers });
      const before = engine.seen.length;
      expect((yield* ask({})).status, `${path} without the secret`).toBe(403);
      for (const wrong of ["", "0", HUMAN_SECRET.slice(1), `${HUMAN_SECRET}0`, "0".repeat(64)]) {
        const refused = yield* ask({ "x-agentville-human": wrong });
        expect(refused.status, `${path} with ${JSON.stringify(wrong)}`).toBe(403);
      }
      expect(engine.seen.length, "a refused decision never reaches the engine").toBe(before);
      expect((yield* ask({ "x-agentville-human": HUMAN_SECRET })).status, path).toBe(200);
      expect(JSON.stringify(engine.seen.at(-1)), "the engine never sees it").not.toContain(
        HUMAN_SECRET,
      );
      expect(engine.seen.at(-1)!.headers["x-agentville-human"]).toBeUndefined();
    }
  }),
);

it.live("refuses the desktop secret from any other session, client, scope or server", () =>
  Effect.gen(function* () {
    const { engine, issue, issueBrowser, cookie, send, port } = yield* makeFixture({
      humanSecret: HUMAN_SECRET,
    });
    const secret = { "x-agentville-human": HUMAN_SECRET };
    const path = "/api/agentville/gateway/outbox/decide";
    const desktop = (yield* issue(HUMAN_SCOPES)).token;
    const refused = {
      "a CLI session": yield* send(path, {
        method: "POST",
        token: (yield* issue(HUMAN_SCOPES, "reusable-dev-token")).token,
        headers: secret,
      }),
      "a browser session": yield* send(path, {
        method: "POST",
        headers: {
          ...secret,
          cookie: cookie((yield* issueBrowser(HUMAN_SCOPES)).token),
          origin: `http://127.0.0.1:${port}`,
        },
      }),
      "a client behind a proxy": yield* send(path, {
        method: "POST",
        token: desktop,
        headers: { ...secret, "x-forwarded-for": "192.168.1.20" },
      }),
      "a client on another host name": yield* send(path, {
        method: "POST",
        token: desktop,
        headers: { ...secret, host: "studio.example" },
      }),
      "another page": yield* send(path, {
        method: "POST",
        token: desktop,
        headers: { ...secret, origin: "http://localhost:3000" },
      }),
      "a session without the scope": yield* send(path, {
        method: "POST",
        token: (yield* issue([AuthTerminalOperateScope])).token,
        headers: secret,
      }),
      "a CLI session on an open route": yield* send("/api/agentville/agents", {
        token: (yield* issue([AuthOrchestrationReadScope], "reusable-dev-token")).token,
        headers: secret,
      }),
    };
    for (const [who, response] of Object.entries(refused)) expect(response.status, who).toBe(403);
    expect(engine.seen).toEqual([]);

    const plain = yield* makeFixture();
    const response = yield* plain.send(path, {
      method: "POST",
      token: (yield* plain.issue(HUMAN_SCOPES)).token,
      headers: secret,
    });
    expect(response.status, "a server started without a secret").toBe(403);
    expect(plain.engine.seen).toEqual([]);
  }),
);

const DEV_ORIGIN = "http://localhost:5733";
const EXTRA_DEV_ORIGIN = "http://studio.example:5733";
const FOREIGN_ORIGINS = ["https://evil.example", "http://localhost:3000", "null"];
/** The extra dev origins are set in both, since a packaged server must ignore them. */
const CORS_MODES: ReadonlyArray<{
  readonly mode: string;
  readonly config: NonNullable<NonNullable<Parameters<typeof makeProxyFixture>[1]>["config"]>;
  readonly pages: ReadonlyArray<string>;
  readonly others: ReadonlyArray<string>;
}> = [
  {
    mode: "packaged",
    config: { devAllowedOrigins: [EXTRA_DEV_ORIGIN] },
    pages: [...DESKTOP_RENDERER_ORIGINS],
    others: [DEV_ORIGIN, EXTRA_DEV_ORIGIN, ...FOREIGN_ORIGINS],
  },
  {
    mode: "dev",
    config: { devUrl: new URL(DEV_ORIGIN), devAllowedOrigins: [EXTRA_DEV_ORIGIN] },
    pages: [...DESKTOP_RENDERER_ORIGINS, DEV_ORIGIN, EXTRA_DEV_ORIGIN],
    others: FOREIGN_ORIGINS,
  },
];
const ENGINE_PREFLIGHT = {
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE",
  "access-control-allow-headers": "authorization,content-type",
  "access-control-max-age": "600",
};
const corsHeaders = (response: { readonly headers: NodeHttp.IncomingHttpHeaders }) =>
  Object.fromEntries(
    Object.entries(response.headers).filter(([name]) => name.startsWith("access-control-")),
  );
const preflight = (method: string, origin: string | undefined) => ({
  method: "OPTIONS",
  headers: {
    ...(origin === undefined ? {} : { origin }),
    "access-control-request-method": method,
    "access-control-request-headers": "authorization,content-type",
  },
});

/** One route a page may call itself for each method, so a refusal is about the origin. */
const PAGE_CALLS = [
  ["GET", "/api/agentville/agents"],
  // The viewer reads an artifact's page and each of its files.
  ["GET", "/artifact-view/a/index.html"],
  ["GET", "/artifact-view/a/files/logo.png"],
  ["POST", "/api/agentville/term/a1"],
  ["PUT", "/api/agentville/world-plan"],
  // A thread's id is free text, so it can hold either kind of slash.
  ["PATCH", "/api/agentville/overrides/t3%3Alocal%3Aa%2Fb"],
  ["DELETE", "/api/agentville/term/t3%3Alocal%3Aa%5Cb"],
] as const;

it.live("lets the app's own pages use every method across origins, and no other page", () =>
  Effect.gen(function* () {
    for (const { mode, config, pages, others } of CORS_MODES) {
      const { engine, issue, send } = yield* makeFixture({ config });
      const { token } = yield* issue(ALL_SCOPES);
      for (const origin of [...pages, ...others, undefined]) {
        // Without an Origin it is the packaged desktop page, or a client that ignores CORS.
        const page = origin ?? DESKTOP_RENDERER_ORIGINS[0];
        const granted = pages.includes(page) ? { "access-control-allow-origin": page } : {};
        // The proxy's own Origin check on writes knows the desktop pages, not the dev server's.
        const refused =
          origin !== undefined &&
          !(DESKTOP_RENDERER_ORIGINS as ReadonlyArray<string>).includes(origin);
        for (const [method, path] of PAGE_CALLS) {
          const who = `${method} from ${origin}, ${mode}`;
          const asked = yield* send(path, preflight(method, origin));
          expect(asked.status, who).toBe(204);
          expect(corsHeaders(asked), who).toEqual({ ...ENGINE_PREFLIGHT, ...granted });
          expect(asked.headers.vary, who).toBe("Origin");

          const before = engine.seen.length;
          const response = yield* send(path, {
            method,
            token,
            headers: origin === undefined ? {} : { origin },
          });
          expect(response.status, who).toBe(refused && method !== "GET" ? 403 : 200);
          expect(engine.seen.length - before, who).toBe(response.status === 200 ? 1 : 0);
          expect(corsHeaders(response), who).toEqual(granted);
          expect(response.headers.vary, who).toContain("Origin");
        }
      }
    }
  }),
);

it.live("lets the packaged desktop page read every answer, and no page shown inside it", () =>
  Effect.gen(function* () {
    const { issue, send, port } = yield* makeFixture();
    const { token } = yield* issue(ALL_SCOPES);
    const [desktop] = DESKTOP_RENDERER_ORIGINS;
    const shown = [
      // Electron names no frame for some requests.
      { origin: desktop, frame: { parent: null } },
      { origin: desktop, frame: null },
      { origin: "null", frame: { parent: {} } },
      { origin: "null", frame: null },
      { origin: "https://evil.example", frame: { parent: {} } },
    ];
    for (const { origin, frame } of shown) {
      /** As it leaves the packaged app: through the real policy of its main window. */
      const ask = (path: string, init: NonNullable<Parameters<typeof send>[1]>) => {
        const requestHeaders = { ...init.headers, Origin: origin, "Sec-Fetch-Mode": "cors" };
        const kept = stripDesktopOriginHeaders(
          { desktopOrigin: desktop, mainWebContentsId: 1, isDevelopment: false },
          { url: `http://127.0.0.1:${port}${path}`, webContentsId: 1, frame, requestHeaders },
        );
        return send(path, { ...init, headers: kept ?? requestHeaders });
      };
      const canRead = (response: { readonly headers: NodeHttp.IncomingHttpHeaders }) =>
        ["*", origin].includes(response.headers["access-control-allow-origin"] ?? "");
      for (const [method, path] of PAGE_CALLS) {
        const who = `${method} from ${origin}, frame ${frame && String(frame.parent)}`;
        const asked = yield* ask(path, preflight(method, undefined));
        expect(canRead(asked), who).toBe(origin === desktop);
        expect(asked.headers, who).toMatchObject({ ...ENGINE_PREFLIGHT, vary: "Origin" });
        const answers = [
          yield* ask(path, { method, token }),
          yield* ask(path, { method }),
          yield* ask("/api/agentville/nope", { method, token }),
        ];
        expect(answers.map(canRead), who).toEqual(answers.map(() => origin === desktop));
        if (origin === desktop) {
          expect(
            answers.map(({ status }) => status),
            who,
          ).toEqual([200, 401, 404]);
        }
      }
    }
  }),
);

it.live("keeps person-only decisions from the desktop page's own token", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture({ humanSecret: HUMAN_SECRET });
    const { token } = yield* issue(ALL_SCOPES);
    for (const origin of DESKTOP_RENDERER_ORIGINS) {
      for (const { method, path } of AGENTVILLE_HUMAN_ACTIONS) {
        const who = `${method} ${path} from ${origin}`;
        const asked = yield* send(`/api/agentville${path}`, preflight(method, origin));
        expect(asked.headers["access-control-allow-headers"], who).not.toContain(
          AGENTVILLE_HUMAN_HEADER,
        );
        const response = yield* send(`/api/agentville${path}`, {
          method,
          token,
          headers: { origin },
        });
        expect(response.status, who).toBe(403);
        expect(response.body, who).toContain("Do this in a browser signed in");
        expect(response.headers["access-control-allow-origin"], who).toBe(origin);
      }
    }
    expect(engine.seen).toEqual([]);
  }),
);

it.live("answers for the engine on every path below its prefix, and as before elsewhere", () =>
  Effect.gen(function* () {
    const [origin] = DESKTOP_RENDERER_ORIGINS;
    const shared = {
      "access-control-allow-methods": browserApiCorsAllowedMethods.join(", "),
      "access-control-allow-headers": browserApiCorsAllowedHeaders.join(","),
      "access-control-expose-headers": browserApiCorsExposedHeaders.join(","),
      "access-control-max-age": "600",
    };
    for (const { mode, config } of CORS_MODES) {
      const { send } = yield* makeFixture({ config });
      const answer = (path: string) =>
        Effect.map(send(path, preflight("PATCH", origin)), corsHeaders);
      for (const path of [
        "/api/agentville",
        "/api/agentville/",
        "/api/agentville/agents",
        "/api/agentville?next=1",
        "/api/agentville/agents?next=//x%2F..%2Fy",
        "/api/agentville//agents",
        "/api/agentville/..\\environment",
        "/api/agentville/a%2Fb",
        "/api/agentville/a%5cb",
        "/api/agentville/..",
        "/api/agentville/.",
        "/api/agentville/../environment",
        "/api/agentville/./agents",
        "/api/agentville/%2e%2E/environment",
        "/api/agentville/.%2e/environment",
        "/api/agentville/..%2Fenvironment",
        "/artifact-view",
        "/artifact-view/a/index.html?v=2",
        "/artifact-view/a/%2e%2E/b/index.html",
        "/artifact-view/../api/environment",
      ]) {
        expect(yield* answer(path), `${path}, ${mode}`).toEqual({
          ...ENGINE_PREFLIGHT,
          "access-control-allow-origin": origin,
        });
        // The proxy says why it refuses. A path that goes elsewhere gets the router's empty 404.
        expect((yield* send(path)).body, path).not.toBe("");
      }
      for (const path of [
        "/api/agentvilleX",
        "/api/agentvilleX/agents",
        "/api/agentville%2Fagents",
        "/api/agentville%3Fx/agents",
        "/api%2Fagentville/agents",
        "/api/%61gentville/agents",
        "/API/agentville/agents",
        "/api/Agentville/agents",
        "//api/agentville/agents",
        "/api//agentville/agents",
        "/api/agentville\\agents",
        "/api/x/../agentville/agents",
        "/api/environment?next=/api/agentville/agents",
        "/api/environment?next=/artifact-view/a/index.html",
        "/artifact-viewX/a/index.html",
        "/artifact-view%2Fa/index.html",
        "//artifact-view/a/index.html",
        "/",
      ]) {
        expect(yield* answer(path), `${path}, ${mode}`).toEqual({
          ...shared,
          ...(mode === "dev"
            ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" }
            : { "access-control-allow-origin": "*" }),
        });
      }
    }
  }),
);

it("lists each method and path once", () => {
  const entries = AgentvilleProxy.ENGINE_ROUTES.map((entry) => `${entry.method} ${entry.path}`);
  expect(entries.filter((entry, index) => entries.indexOf(entry) !== index)).toEqual([]);
});

it("rejects a human-only read", () => {
  expect(() =>
    AgentvilleProxy.compileRoutes([
      { method: "GET", path: "/agents", scope: AuthOrchestrationReadScope, humanOnly: true },
    ]),
  ).toThrow(/human-only/);
});

const openNodeSocket = (url: string, headers: Record<string, string>) =>
  Effect.promise(
    () =>
      new Promise<{ readonly opened: boolean; readonly status?: number | undefined }>((resolve) => {
        const socket = new NodeWS.WebSocket(url, { headers });
        // The engine's greeting: the proxy accepted the socket and reached the engine.
        socket.once("message", () => {
          socket.close();
          resolve({ opened: true });
        });
        socket.once("unexpected-response", (_req, res) => {
          resolve({ opened: false, status: res.statusCode });
          socket.terminate();
        });
        socket.once("error", () => resolve({ opened: false }));
      }),
  );

it.live("[parity:E7] requires preview control for the browser relay", () =>
  Effect.gen(function* () {
    const { issueBrowser, cookie, port } = yield* makeFixture();
    const url = `ws://127.0.0.1:${port}/api/agentville/browsers/live?browser=a&target=b`;
    for (const scope of [AuthOrchestrationReadScope, AuthPreviewOperateScope]) {
      const session = yield* issueBrowser([scope]);
      const result = yield* openNodeSocket(url, {
        cookie: cookie(session.token),
        origin: `http://127.0.0.1:${port}`,
      });
      expect(result.opened).toBe(scope === AuthPreviewOperateScope);
    }
  }),
);

it.live("refuses a cookie terminal socket from a foreign Origin", () =>
  Effect.gen(function* () {
    const { engine, issueBrowser, cookie, port } = yield* makeFixture();
    const browser = yield* issueBrowser([AuthTerminalOperateScope]);
    const url = `ws://127.0.0.1:${port}/api/agentville/term/ws?ticket=t`;
    for (const origin of ["http://localhost:3000", "null"]) {
      const refused = yield* openNodeSocket(url, { cookie: cookie(browser.token), origin });
      expect(refused.opened, origin).toBe(false);
    }
    expect(engine.upgrades).toHaveLength(0);
    const own = yield* openNodeSocket(url, {
      cookie: cookie(browser.token),
      origin: `http://127.0.0.1:${port}`,
    });
    expect(own).toEqual({ opened: true });
    expect(engine.upgrades).toHaveLength(1);
  }),
);

it.live("does not follow engine redirects or pass their Location on", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    const session = yield* issue([AuthOrchestrationReadScope]);
    const before = engine.seen.length;
    const response = yield* send("/api/agentville/agents?redirect=1", { token: session.token });
    expect(response.status).toBe(302);
    expect(response.headers.location).toBeUndefined();
    expect(engine.seen.length).toBe(before + 1);
  }),
);

it.live("forwards an encoded slash as part of one path segment", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    const session = yield* issue([AuthTerminalOperateScope]);
    const response = yield* send("/api/agentville/term/a%2F..%2Fx", {
      method: "POST",
      token: session.token,
    });
    expect(response.status).toBe(200);
    expect(engine.seen.at(-1)!.url).toBe("/api/term/a%2F..%2Fx");
  }),
);

it.live("refuses a request that asks to upgrade without being a WebSocket GET", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    const session = yield* issue([AuthTerminalOperateScope]);
    const before = engine.seen.length;
    for (const [method, upgrade] of [
      ["POST", "websocket"],
      ["GET", "h2c"],
    ] as const) {
      const response = yield* send("/api/agentville/term/ws", {
        method,
        token: session.token,
        headers: { connection: "upgrade", upgrade },
      });
      expect(response.status, `${method} ${upgrade}`).toBe(400);
    }
    expect(engine.seen.length).toBe(before);
    expect(engine.upgrades).toHaveLength(0);
  }),
);

it("treats a session as local only when its subject and recorded address allow it", () => {
  expect(AgentvilleProxy.isLocalSession("desktop-bootstrap", undefined)).toBe(true);
  expect(AgentvilleProxy.isLocalSession("reusable-dev-token", undefined)).toBe(true);
  expect(AgentvilleProxy.isLocalSession("administrative-bootstrap", "127.0.0.1")).toBe(true);
  expect(AgentvilleProxy.isLocalSession("administrative-bootstrap", "100.64.0.2")).toBe(false);
  expect(AgentvilleProxy.isLocalSession("administrative-bootstrap", undefined)).toBe(false);
  expect(AgentvilleProxy.isLocalSession("mcp-client", "127.0.0.1")).toBe(false);
});

it.live("accepts loopback Host spellings", () =>
  Effect.gen(function* () {
    const { issue, send, port } = yield* makeFixture();
    const session = yield* issue([AuthOrchestrationReadScope]);
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
      const response = yield* send("/api/agentville/agents", {
        token: session.token,
        headers: { host },
      });
      expect(response.status, host).toBe(200);
    }
  }),
);

const openSocket = (url: string) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<
          { readonly socket: WebSocket; readonly first: Promise<string> } | { readonly error: true }
        >((resolve) => {
          const socket = new WebSocket(url);
          const first = new Promise<string>((onMessage) =>
            socket.addEventListener("message", ({ data }) => onMessage(String(data)), {
              once: true,
            }),
          );
          socket.addEventListener("open", () => resolve({ socket, first }), { once: true });
          socket.addEventListener("error", () => resolve({ error: true }), { once: true });
        }),
    ),
    (opened) => Effect.sync(() => ("socket" in opened ? opened.socket.close() : undefined)),
  );

it.live("passes terminal sockets through with the engine's origin", () =>
  Effect.gen(function* () {
    const { engine, auth, sessions, issue, port } = yield* makeFixture();
    const session = yield* issue([AuthTerminalOperateScope]);
    const { ticket } = yield* auth.issueWebSocketTicket(session, { use: "media" });
    const opened = yield* openSocket(
      `ws://127.0.0.1:${port}/api/agentville/term/ws?ticket=engine-ticket&wsTicket=${encodeURIComponent(Redacted.value(ticket))}`,
    );
    if (!("socket" in opened)) throw new Error("The proxy refused the socket");
    expect(yield* Effect.promise(() => opened.first)).toBe("hello");
    const echoed = new Promise<string>((resolve) =>
      opened.socket.addEventListener("message", ({ data }) => resolve(String(data)), {
        once: true,
      }),
    );
    opened.socket.send("ls\r");
    expect(yield* Effect.promise(() => echoed)).toBe("ls\r");

    const upgrade = engine.upgrades.at(-1)!;
    expect(upgrade.url).toBe("/api/term/ws?ticket=engine-ticket");
    expect(upgrade.headers.origin).toBe(engine.origin);
    expect(upgrade.headers["x-agentville-ui"]).toBeUndefined();
    expect(upgrade.headers["x-agentville-via"]).toBe("agentville-code");
    expect(upgrade.headers.cookie).toBeUndefined();
    expect(upgrade.headers.authorization).toBeUndefined();

    // Revoking the session closes the terminal.
    const closed = new Promise<void>((resolve) =>
      opened.socket.addEventListener("close", () => resolve(), { once: true }),
    );
    yield* sessions.revoke(session.sessionId);
    yield* Effect.promise(() => closed);
  }),
);

it.live("delivers everything a terminal sent, then closes the way the engine did", () =>
  Effect.gen(function* () {
    const { auth, issue, port } = yield* makeFixture();
    const session = yield* issue([AuthTerminalOperateScope]);
    const end = Effect.fn("end")(function* (command: string) {
      const { ticket } = yield* auth.issueWebSocketTicket(session, { use: "media" });
      const opened = yield* openSocket(
        `ws://127.0.0.1:${port}/api/agentville/term/ws?ticket=t&wsTicket=${encodeURIComponent(Redacted.value(ticket))}`,
      );
      if (!("socket" in opened)) throw new Error("The proxy refused the socket");
      yield* Effect.promise(() => opened.first);
      let last: unknown;
      opened.socket.addEventListener("message", ({ data }) => (last = data));
      const closed = new Promise<CloseEvent>((resolve) =>
        opened.socket.addEventListener("close", resolve, { once: true }),
      );
      opened.socket.send(command);
      const { code, reason } = yield* Effect.promise(() => closed);
      return { last, code, reason };
    });
    expect(yield* end("exit")).toEqual({
      last: '{"type":"exit","code":7}',
      code: 1000,
      reason: "exited",
    });
    expect(yield* end("restart")).toMatchObject({ code: 1012 });
    expect(yield* end("crash")).toMatchObject({ code: 1011 });
  }),
);

it.live("refuses terminal sockets without terminal:operate or from a remote session", () =>
  Effect.gen(function* () {
    const { engine, auth, issue, port } = yield* makeFixture();
    for (const session of [
      yield* issue([AuthOrchestrationReadScope, AuthTerminalReadScope]),
      yield* issue([AuthTerminalOperateScope], "cloud-connect"),
    ]) {
      const { ticket } = yield* auth.issueWebSocketTicket(session, { use: "media" });
      const opened = yield* openSocket(
        `ws://127.0.0.1:${port}/api/agentville/term/ws?ticket=t&wsTicket=${encodeURIComponent(Redacted.value(ticket))}`,
      );
      expect("error" in opened).toBe(true);
    }
    expect(engine.upgrades).toHaveLength(0);
  }),
);

it.live("reports a running engine as ok with its EngineInfo", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture();
    const session = yield* issue([AuthOrchestrationReadScope]);
    const response = yield* send("/api/agentville/_status", { token: session.token });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ engine: RUNNING_ENGINE, health: "ok" });
    expect(engine.seen.at(-1)!.headers.origin).toBe(engine.origin);
  }),
);

it.live(
  "reports refused for a refused engine, a newer API and a program that is not the engine",
  () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<{
        readonly options: FakeEngineOptions;
        readonly engine: boolean;
      }> = [
        {
          options: {
            engineInfo: {
              ...RUNNING_ENGINE,
              state: "refused",
              refusal: { code: "locked", message: "x" },
            },
          },
          engine: true,
        },
        { options: { engineInfo: { ...RUNNING_ENGINE, apiVersion: 2 } }, engine: true },
        { options: { engineInfo: { ...RUNNING_ENGINE, engine: "something-else" } }, engine: false },
        { options: { engineText: "<html>not agentville</html>" }, engine: false },
        { options: { engineText: "{}", engineStatus: 403 }, engine: false },
      ];
      for (const { options, engine } of cases) {
        const fixture = yield* makeFixture(options);
        const session = yield* fixture.issue([AuthOrchestrationReadScope]);
        const body = JSON.parse(
          (yield* fixture.send("/api/agentville/_status", { token: session.token })).body,
        );
        expect(body.health, JSON.stringify(options)).toBe("refused");
        expect(body.engine === null, JSON.stringify(options)).toBe(!engine);
        // Only another program is named: an engine says itself why it doesn't run.
        expect(body.portHolder, JSON.stringify(options)).toEqual(
          engine
            ? undefined
            : expect.objectContaining({ port: Number(new URL(fixture.engine.origin).port) }),
        );
      }
    }),
);

it.live("reports down and answers 503 when nothing listens, and never starts an engine", () =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(closedPort);
    const { issue, send } = yield* makeFixture({ engineUrl: `http://127.0.0.1:${port}` });
    const session = yield* issue([AuthOrchestrationReadScope]);
    for (let attempt = 0; attempt < 3; attempt++) {
      const status = yield* send("/api/agentville/_status", { token: session.token });
      expect(JSON.parse(status.body)).toEqual({ engine: null, health: "down" });
    }
    const proxied = yield* send("/api/agentville/agents", { token: session.token });
    expect(proxied.status).toBe(503);
    expect(JSON.parse(proxied.body).health).toBe("down");
    expect(yield* Effect.promise(() => isListening(port))).toBe(false);
  }),
);

it.live(
  "asks who has the port only for a signed-in page without an engine, and not every time",
  () =>
    Effect.gen(function* () {
      let asked = 0;
      const portHolders = {
        find: () => Effect.sync(() => ({ name: "python3", pid: 40 + ++asked })),
        isEngine: () => Effect.succeed(false),
      };
      const engine = yield* makeFixture({ portHolders });
      const reader = yield* engine.issue([AuthOrchestrationReadScope]);
      yield* engine.send("/api/agentville/_status", { token: reader.token });
      expect(asked).toBe(0);

      const other = yield* makeFixture({ engineText: "<html>not agentville</html>", portHolders });
      const refused = yield* other.send("/api/agentville/_status");
      expect(refused.status).toBe(401);
      expect(refused.body).not.toContain("python3");
      expect(asked).toBe(0);

      const session = yield* other.issue([AuthOrchestrationReadScope]);
      for (let attempt = 0; attempt < 3; attempt++) {
        const status = yield* other.send("/api/agentville/_status", { token: session.token });
        expect(JSON.parse(status.body).portHolder).toEqual({
          port: Number(new URL(other.engine.origin).port),
          name: "python3",
          pid: 41,
        });
      }
      expect(asked).toBe(1);
    }),
);

it.live("leaves the name out when the system doesn't say who has the port", () =>
  Effect.gen(function* () {
    const { engine, issue, send } = yield* makeFixture({
      engineText: "<html>not agentville</html>",
      portHolders: { find: () => Effect.succeed(null), isEngine: () => Effect.succeed(false) },
    });
    const session = yield* issue([AuthOrchestrationReadScope]);
    const status = yield* send("/api/agentville/_status", { token: session.token });
    expect(JSON.parse(status.body).portHolder).toEqual({
      port: Number(new URL(engine.origin).port),
      name: null,
      pid: null,
    });
  }),
);

const platform = HostProcess.Platform.defaultValue();
/** Minimal Linux systems have no lsof, so nobody can tell there who has a port. */
const canAskWho =
  platform === "win32" || NodeFS.existsSync(lsofPortHolderCommand(platform, 1).command);

it.live.skipIf(!canAskWho)("never takes the engine itself for another program", () =>
  Effect.gen(function* () {
    const engineDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentville-lock-"));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => NodeFS.rmSync(engineDir, { recursive: true, force: true })),
    );
    // Listens, and is too busy to answer the way an engine does.
    const { engine, issue, send } = yield* makeFixture({ engineText: "{}", engineDir });
    const port = Number(new URL(engine.origin).port);
    const session = yield* issue([AuthOrchestrationReadScope]);
    const status = send("/api/agentville/_status", { token: session.token });
    NodeFS.writeFileSync(
      NodePath.join(engineDir, "engine.lock"),
      JSON.stringify({ pid: process.pid, owner: "agentville", port }),
    );
    expect(JSON.parse((yield* status).body)).toEqual({ engine: null, health: "refused" });
    // The lock of an engine that is gone.
    NodeFS.writeFileSync(
      NodePath.join(engineDir, "engine.lock"),
      JSON.stringify({ pid: process.pid + 1, owner: "agentville", port }),
    );
    expect(JSON.parse((yield* status).body).portHolder.pid).toBe(process.pid);
  }),
);

/** What a program that never answers does once it has a request. */
const SILENCES = {
  "never writes": "",
  "sends headers but never the end":
    "c.write('HTTP/1.1 200 OK\\r\\nContent-Type: application/json\\r\\nContent-Length: 1000\\r\\n\\r\\n')",
};

const silentProgram = (silence: keyof typeof SILENCES) =>
  Effect.gen(function* () {
    const program = yield* Effect.acquireRelease(
      Effect.sync(() =>
        NodeChildProcess.spawn(
          process.execPath,
          [
            "-e",
            `const s = require('node:net').createServer((c) => {
              c.on('error', () => {});
              c.once('data', () => { ${SILENCES[silence]} });
            }).listen(0, '127.0.0.1', () => console.log(s.address().port))`,
            "--",
            "--api-key=not-for-the-page",
          ],
          { stdio: ["ignore", "pipe", "ignore"] },
        ),
      ),
      (child) => Effect.sync(() => child.kill()),
    );
    const port = yield* Effect.promise(
      () =>
        new Promise<number>((resolve, reject) => {
          program.stdout.once("data", (data: Buffer) => resolve(Number(data.toString())));
          program.once("exit", (code) => reject(new Error(`The program ended with ${code}`)));
        }),
    );
    return { pid: program.pid, port };
  });

for (const silence of ["never writes", "sends headers but never the end"] as const) {
  it.live.skipIf(!canAskWho)(
    `names a program on the port that ${silence}, and gives up a read`,
    () =>
      Effect.gen(function* () {
        const { pid, port } = yield* silentProgram(silence);
        const { issue, send } = yield* makeFixture({ engineUrl: `http://127.0.0.1:${port}` });
        const session = yield* issue([AuthOrchestrationReadScope]);
        const read = send("/api/agentville/agents", { token: session.token }).pipe(Effect.exit);
        const [status, answer] = yield* Effect.all(
          [send("/api/agentville/_status", { token: session.token }), read],
          { concurrency: 2 },
        );
        expect(JSON.parse(status.body)).toEqual({
          engine: null,
          health: "down",
          portHolder: { port, name: expect.any(String), pid },
        });
        // Not what the program has in its command line.
        expect(status.body).not.toContain("not-for-the-page");
        // Without headers we can still say it; after them only the broken connection does.

        if (silence === "never writes") {
          expect(Exit.isSuccess(answer) && answer.value.status).toBe(503);
        } else expect(Exit.isFailure(answer)).toBe(true);
      }),
  );
}

const OTHER_PROGRAM = {
  find: () => Effect.succeed({ pid: 42, name: "python3" }),
  isEngine: () => Effect.succeed(false),
};

/** Resolves once somebody has asked `times` times. */
function askedTimes(times: number) {
  const { promise, resolve } = Promise.withResolvers<void>();
  let left = times;
  return { promise, onAsked: () => void (--left === 0 && resolve()) };
}

it.live("gives an engine that is only slow its time, healthy or too busy to say so", () =>
  Effect.gen(function* () {
    const ask = Effect.fnUntraced(function* (options: Parameters<typeof makeFixture>[0]) {
      // By the second question, the first has had its answer and hasn't ended the request.
      const { promise, onAsked } = askedTimes(2);
      const { issue, send } = yield* makeFixture({ ...options, answersAfter: promise, onAsked });
      const session = yield* issue([AuthOrchestrationReadScope]);
      return (yield* send("/api/agentville/agents", { token: session.token })).status;
    });
    const own = { ...OTHER_PROGRAM, isEngine: () => Effect.succeed(true) };
    expect(
      yield* Effect.all(
        [ask({ portHolders: OTHER_PROGRAM }), ask({ portHolders: own, engineSilent: true })],
        { concurrency: 2 },
      ),
    ).toEqual([200, 200]);
  }),
);

it.live("asks a slow engine once a round, however many reads are open", () =>
  Effect.gen(function* () {
    const { promise, resolve } = Promise.withResolvers<void>();
    const { engine, issue, send } = yield* makeFixture({
      engineSilent: true,
      answersAfter: promise,
      // Comes 2 seconds after the question, so every other question of this round is there by then.
      portHolders: {
        ...OTHER_PROGRAM,
        isEngine: () =>
          Effect.sync(() => {
            resolve();
            return true;
          }),
      },
    });
    const session = yield* issue([AuthOrchestrationReadScope]);
    const read = send("/api/agentville/agents", { token: session.token });
    const answers = yield* Effect.all([read, read, read, read, read], { concurrency: 5 });
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    expect(engine.seen.filter(({ url }) => url === "/api/engine")).toHaveLength(1);
  }),
);

it.live("never gives up a write, because the other side may have done it", () =>
  Effect.gen(function* () {
    const { promise, resolve } = Promise.withResolvers<void>();
    const { engine, issue, send, port } = yield* makeFixture({
      portHolders: OTHER_PROGRAM,
      engineSilent: true,
      answersAfter: promise,
    });
    const session = yield* issue(ALL_SCOPES);
    const write = send("/api/agentville/notify/clear", {
      method: "POST",
      token: session.token,
      headers: { origin: `http://127.0.0.1:${port}` },
    });
    // Two reads after another take longer than the write would be given.
    const read = send("/api/agentville/agents", { token: session.token });
    const reads = Effect.gen(function* () {
      const given = [(yield* read).status, (yield* read).status];
      resolve();
      return given;
    });
    const [written, given] = yield* Effect.all([write, reads], { concurrency: 2 });
    expect([written.status, given]).toEqual([200, [503, 503]]);
    expect(engine.seen.filter(({ method }) => method === "POST")).toHaveLength(1);
  }),
);

it("contains no code that could start or signal an engine process", () => {
  const dir = import.meta.dirname;
  const sources = NodeFS.readdirSync(dir).filter(
    (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
  );
  expect(sources.length).toBeGreaterThan(0);
  for (const name of sources) {
    const text = NodeFS.readFileSync(NodePath.join(dir, name), "utf8");
    expect(text, name).not.toMatch(
      /child_process|ChildProcess|processRunner|\bspawn\(|\bexecFile|launchctl|process\.kill|kickstart/,
    );
  }
});

it.live("serves artifacts sandboxed, to a signed-in request and never to a ticket", () =>
  Effect.gen(function* () {
    const { engine, auth, issue, issueBrowser, cookie, send } = yield* makeFixture();
    const session = yield* issue([AuthOrchestrationReadScope]);
    const browser = yield* issueBrowser([AuthOrchestrationReadScope]);
    const signedIn = { headers: { cookie: cookie(browser.token) } };
    const response = yield* send("/artifact-view/abc/index.html?v=2&dpop=proof", {
      token: session.token,
      headers: { "x-agentville-ui": "1" },
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe("<p>artifact</p>");
    expect(response.headers["content-security-policy"]).toBe("sandbox allow-scripts");
    const seen = engine.seen.at(-1)!;
    expect(seen.url).toBe("/artifact-view/abc/index.html?v=2");
    expect(seen.headers["x-agentville-ui"]).toBeUndefined();
    expect(seen.headers.origin).toBe(engine.origin);

    expect(
      (yield* send("/artifact-view/abc/index.html", { method: "POST", token: session.token }))
        .status,
    ).toBe(405);
    expect((yield* send("/artifact-view/abc/index.html")).status).toBe(401);
    expect((yield* send("/artifact-view/abc/files/logo.png", signedIn)).status).toBe(200);

    // A page knows its own address, so a ticket there would open every other artifact to it.
    const { ticket } = yield* auth.issueWebSocketTicket(session, { use: "media" });
    const wsTicket = encodeURIComponent(Redacted.value(ticket));
    const before = engine.seen.length;
    for (const options of [{}, { token: session.token }, signedIn]) {
      const held = yield* send(`/artifact-view/abc/index.html?wsTicket=${wsTicket}`, options);
      expect(held.status).toBe(401);
      expect(held.body).not.toContain("artifact</p>");
    }
    expect(engine.seen.length).toBe(before);

    // The engine's routes take the ticket. A page with an opaque origin still reads nothing there.
    const read = yield* send(`/api/agentville/agents?wsTicket=${wsTicket}`, {
      headers: { origin: "null" },
    });
    expect(read.status).toBe(200);
    expect(corsHeaders(read)).toEqual({});
  }),
);

it("accepts only plain loopback http origins for AGENTVILLE_ENGINE_URL", () => {
  expect(parseEngineBaseUrl("http://127.0.0.1:5275")).toBe("http://127.0.0.1:5275");
  expect(parseEngineBaseUrl("http://localhost:6000/")).toBe("http://localhost:6000");
  expect(parseEngineBaseUrl("http://[::1]:5275")).toBe("http://[::1]:5275");
  for (const bad of [
    "https://127.0.0.1:5275",
    "http://192.168.1.5:5275",
    "http://example.com:5275",
    "http://127.0.0.2:5275",
    "http://user:pw@127.0.0.1:5275",
    "http://127.0.0.1:5275/api",
    "ws://127.0.0.1:5275",
    "not a url",
  ]) {
    expect(parseEngineBaseUrl(bad), bad).toBeUndefined();
  }
});

it.live(
  "[parity:J1] [parity:J2] proxies /skills (read) and /helper (read + settings:write) without x-agentville-ui",
  () =>
    Effect.gen(function* () {
      const { engine, issue, send } = yield* makeFixture();
      const readSession = yield* issue([AuthOrchestrationReadScope]);
      const writeSession = yield* issue([AuthOrchestrationReadScope, AuthSettingsWriteScope]);

      const skillsRes = yield* send("/api/agentville/skills", { token: readSession.token });
      expect(skillsRes.status).toBe(200);
      expect(engine.seen.at(-1)?.url).toBe("/api/skills");
      expect(engine.seen.at(-1)?.headers["x-agentville-ui"]).toBeUndefined();

      const helperGetRes = yield* send("/api/agentville/helper", { token: readSession.token });
      expect(helperGetRes.status).toBe(200);
      expect(engine.seen.at(-1)?.url).toBe("/api/helper");

      const helperPostDenied = yield* send("/api/agentville/helper", {
        method: "POST",
        token: readSession.token,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      expect(helperPostDenied.status).toBe(403);

      const helperPostAllowed = yield* send("/api/agentville/helper", {
        method: "POST",
        token: writeSession.token,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      expect(helperPostAllowed.status).toBe(200);
      expect(engine.seen.at(-1)?.method).toBe("POST");
      expect(engine.seen.at(-1)?.url).toBe("/api/helper");
      expect(engine.seen.at(-1)?.headers["x-agentville-ui"]).toBeUndefined();
    }),
);
