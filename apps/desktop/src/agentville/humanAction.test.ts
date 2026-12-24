import { assert, describe, it } from "@effect/vitest";
import { PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as NodeEvents from "node:events";

import * as DesktopCustomFrontend from "../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import type { DesktopIpcInvokeEvent } from "../ipc/DesktopIpc.ts";
import { humanAction } from "./humanAction.ts";
import * as AgentvilleOwnPage from "./ownPage.ts";

const SECRET = "a1".repeat(32);
const APP_PAGE = "agentville-code://app/#/village";
const frame = (url: string, parent: unknown = null): DesktopIpcInvokeEvent => ({
  sender: { id: 1 },
  senderFrame: { url, parent },
});
const DECIDE = { method: "POST", path: "/gateway/outbox/decide", body: '{"id":"m1"}' };

const CUSTOM: DesktopCustomFrontend.CustomFrontendSource = { assetDirectory: "/custom" };

/** The app's windows, numbered from 1, as Electron's events and the frontend setting show them. */
class Windows {
  current: DesktopCustomFrontend.CustomFrontendSource | undefined;
  private readonly changed = new Set<() => void>();
  private readonly opened: Array<NodeEvents.EventEmitter> = [];
  private created: (event: unknown, contents: unknown) => void = () => {};

  readonly layer = AgentvilleOwnPage.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(DesktopCustomFrontend.DesktopCustomFrontend, {
          current: () => this.current,
          onChange: (listener: () => void) => Effect.sync(() => void this.changed.add(listener)),
        } as unknown as DesktopCustomFrontend.DesktopCustomFrontend["Service"]),
        Layer.succeed(ElectronApp.ElectronApp, {
          on: (_event: string, created: typeof this.created) =>
            Effect.sync(() => void (this.created = created)),
        } as unknown as ElectronApp.ElectronApp["Service"]),
      ),
    ),
  );

  open() {
    const contents = new NodeEvents.EventEmitter();
    this.opened.push(contents);
    this.created({}, Object.assign(contents, { id: this.opened.length }));
    return this;
  }
  /** `window.open` in the page of `opener`. */
  openFrom(opener: number) {
    this.open();
    this.opened[opener - 1]!.emit("did-create-window", { webContents: this.opened.at(-1) });
    return this;
  }
  startLoad(id: number) {
    this.opened[id - 1]!.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    return this;
  }
  finishLoad(id: number) {
    this.opened[id - 1]!.emit("did-navigate");
    return this;
  }
  load(id: number) {
    return this.startLoad(id).finishLoad(id);
  }
  use(frontend: DesktopCustomFrontend.CustomFrontendSource | undefined, notify = true) {
    this.current = frontend;
    if (notify) for (const listener of this.changed) listener();
    return this;
  }
}

const BUNDLED = undefined;
const RESTART = "A custom frontend was open in this window. Restart the app to use this.";
const RESTORE =
  "A custom frontend can't do this. Restore the bundled frontend, then restart the app.";

const run = (
  request: unknown,
  event: DesktopIpcInvokeEvent | undefined,
  options: {
    readonly secret?: string | null;
    readonly httpBaseUrl?: string;
    /** What the app's windows went through before the page asked. By default one window opened. */
    readonly history?: (windows: Windows) => Windows;
    readonly offline?: boolean;
  } = {},
) => {
  const sent: Array<HttpClientRequest.HttpClientRequest> = [];
  const secret = options.secret === undefined ? SECRET : options.secret;
  const windows = new Windows();
  const layer = Layer.mergeAll(
    Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
      isDevelopment: false,
    } as DesktopEnvironment.DesktopEnvironment["Service"]),
    windows.layer,
    Layer.succeed(DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth, {
      getBearerToken: Effect.succeed("bearer"),
    }),
    Layer.succeed(DesktopBackendPool.DesktopBackendPool, {
      list: Effect.succeed([
        {
          id: PRIMARY_LOCAL_ENVIRONMENT_ID,
          currentConfig: Effect.succeedSome({
            bootstrap: secret === null ? {} : { desktopHumanSecret: secret },
            httpBaseUrl: new URL(options.httpBaseUrl ?? "http://127.0.0.1:3773"),
          }),
        },
      ]),
    } as unknown as DesktopBackendPool.DesktopBackendPool["Service"]),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((outgoing) => {
        sent.push(outgoing);
        return options.offline
          ? Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({ request: outgoing }),
              }),
            )
          : Effect.succeed(
              HttpClientResponse.fromWeb(
                outgoing,
                new Response('{"status":"sent"}', {
                  headers: { "content-type": "application/json" },
                }),
              ),
            );
      }),
    ),
  );
  return Effect.gen(function* () {
    (options.history ?? ((opened) => opened.open().load(1)))(windows);
    return yield* humanAction.handler(request, event);
  }).pipe(
    Effect.provide(layer),
    Effect.exit,
    Effect.map((exit) => ({ exit, sent })),
  );
};

describe("the page's person-only decisions", () => {
  it.effect(
    "adds the launch secret and the app's session, and gives the page the answer only",
    () =>
      Effect.gen(function* () {
        const { exit, sent } = yield* run(DECIDE, frame(APP_PAGE));
        assert.deepEqual(
          exit,
          Exit.succeed({
            status: 200,
            contentType: "application/json",
            body: '{"status":"sent"}',
          }),
        );
        assert.lengthOf(sent, 1);
        assert.equal(sent[0]!.method, "POST");
        assert.equal(
          String(sent[0]!.url),
          "http://127.0.0.1:3773/api/agentville/gateway/outbox/decide",
        );
        assert.equal(sent[0]!.headers["x-agentville-human"], SECRET);
        assert.equal(sent[0]!.headers["authorization"], "Bearer bearer");
        assert.equal(sent[0]!.headers["content-type"], "application/json");
      }),
  );

  const refused: ReadonlyArray<
    readonly [string, unknown, DesktopIpcInvokeEvent | undefined, Parameters<typeof run>[2]?]
  > = [
    ["a subframe of the app's origin", DECIDE, frame(APP_PAGE, { url: APP_PAGE })],
    ["another page in the window", DECIDE, frame("https://example.com/")],
    ["the development app's origin", DECIDE, frame("agentville-code-dev://app/")],
    ["another host of the app's scheme", DECIDE, frame("agentville-code://other/")],
    ["a frame that is gone", DECIDE, { sender: { id: 1 }, senderFrame: null }],
    ["no event", DECIDE, undefined],
    ["a route for any client", { method: "POST", path: "/gateway/outbox/hold" }, frame(APP_PAGE)],
    ["a decision with a query", { ...DECIDE, path: `${DECIDE.path}?x` }, frame(APP_PAGE)],
    ["a terminal", { method: "POST", path: "/term/a1" }, frame(APP_PAGE)],
    ["a path that leaves the list", { method: "DELETE", path: "/accounts/.." }, frame(APP_PAGE)],
    ["another method", { method: "GET", path: "/accounts/acct-1" }, frame(APP_PAGE)],
    ["a server without the secret, as in WSL", DECIDE, frame(APP_PAGE), { secret: null }],
    ["a server elsewhere", DECIDE, frame(APP_PAGE), { httpBaseUrl: "http://192.168.1.9:3773" }],
  ];
  it.effect.each(refused)("refuses %s without sending anything", ([, request, event, options]) =>
    Effect.gen(function* () {
      const { exit, sent } = yield* run(request, event, options);
      assert.isTrue(Exit.isFailure(exit));
      assert.lengthOf(sent, 0);
    }),
  );

  const inWindow = (id: number) => ({ ...frame(APP_PAGE), sender: { id } });
  const spoiled: ReadonlyArray<readonly [string, number, string, (windows: Windows) => Windows]> = [
    ["a custom frontend's page", 1, RESTORE, (app) => app.open().load(1).use(CUSTOM).load(1)],
    [
      "a custom frontend's page that stays when the bundled frontend is restored",
      1,
      RESTART,
      (app) => app.open().load(1).use(CUSTOM).load(1).use(BUNDLED),
    ],
    [
      "the bundled page once it has replaced a custom frontend's, whose pop-out can script it",
      1,
      RESTART,
      (app) => app.open().load(1).use(CUSTOM).load(1).use(BUNDLED).load(1),
    ],
    [
      "the bundled page when a saved custom frontend started, without a notice, while it loaded",
      1,
      RESTART,
      (app) => app.open().startLoad(1).use(CUSTOM, false).finishLoad(1).use(BUNDLED).load(1),
    ],
    [
      "the bundled page in a window that opened while a custom frontend was in use",
      1,
      RESTART,
      (app) => app.use(CUSTOM).open().use(BUNDLED).load(1),
    ],
    [
      "the bundled page when it refused to make way for a custom frontend",
      1,
      RESTART,
      (app) => app.open().load(1).use(CUSTOM).use(BUNDLED),
    ],
    [
      "a new window that the custom frontend's page opened",
      2,
      RESTART,
      (app) => app.open().load(1).use(CUSTOM).load(1).use(BUNDLED).openFrom(1).load(2),
    ],
  ];
  it.effect.each(spoiled)(
    "refuses %s, says what to do, and sends nothing",
    ([, id, error, history]) =>
      Effect.gen(function* () {
        const { exit, sent } = yield* run(DECIDE, inWindow(id), { history });
        assert.deepEqual(
          exit,
          Exit.succeed({
            status: 403,
            contentType: "application/json",
            body: JSON.stringify({ error }),
          }),
        );
        assert.lengthOf(sent, 0);
      }),
  );

  it.effect("sends again from a new window once the bundled frontend is restored", () =>
    Effect.gen(function* () {
      const { exit, sent } = yield* run(DECIDE, inWindow(2), {
        history: (app) =>
          app.open().load(1).use(CUSTOM).load(1).use(BUNDLED).load(1).open().load(2),
      });
      assert.isTrue(Exit.isSuccess(exit));
      assert.lengthOf(sent, 1);
    }),
  );

  it.effect("keeps the secret out of the error when the server is down", () =>
    Effect.gen(function* () {
      const { exit, sent } = yield* run(DECIDE, frame(APP_PAGE), { offline: true });
      assert.lengthOf(sent, 1);
      assert.isTrue(Exit.isFailure(exit));
      if (!Exit.isFailure(exit)) return;
      assert.include(Cause.pretty(exit.cause), "The local server did not answer.");
      assert.notInclude(Cause.pretty(exit.cause) + JSON.stringify(exit.cause), SECRET);
    }),
  );
});
