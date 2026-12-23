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

import * as DesktopCustomFrontend from "../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import type { DesktopIpcInvokeEvent } from "../ipc/DesktopIpc.ts";
import { humanAction } from "./humanAction.ts";

const SECRET = "a1".repeat(32);
const APP_PAGE = "agentville-code://app/#/village";
const frame = (url: string, parent: unknown = null): DesktopIpcInvokeEvent => ({
  sender: { id: 1 },
  senderFrame: { url, parent },
});
const DECIDE = { method: "POST", path: "/gateway/outbox/decide", body: '{"id":"m1"}' };

const run = (
  request: unknown,
  event: DesktopIpcInvokeEvent | undefined,
  options: {
    readonly secret?: string | null;
    readonly httpBaseUrl?: string;
    readonly customFrontend?: boolean;
    readonly offline?: boolean;
  } = {},
) => {
  const sent: Array<HttpClientRequest.HttpClientRequest> = [];
  const secret = options.secret === undefined ? SECRET : options.secret;
  const layer = Layer.mergeAll(
    Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
      isDevelopment: false,
    } as DesktopEnvironment.DesktopEnvironment["Service"]),
    Layer.succeed(DesktopCustomFrontend.DesktopCustomFrontend, {
      current: () => (options.customFrontend ? { assetDirectory: "/custom" } : undefined),
    } as DesktopCustomFrontend.DesktopCustomFrontend["Service"]),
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
  return humanAction.handler(request, event).pipe(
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
    ["a custom frontend", DECIDE, frame(APP_PAGE), { customFrontend: true }],
    ["a route for any client", { method: "POST", path: "/gateway/outbox/hold" }, frame(APP_PAGE)],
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
