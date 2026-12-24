// oxlint-disable effecttsgo/node-builtin-import -- the browser's side of a scenario: a plain loopback HTTP request with a cookie.
/**
 * Runs an engine scenario behind this server's real Agentville proxy. Every call goes the way the
 * web app's does: a browser session cookie and origin, the route policy, then the vendored engine.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import * as NodeHttp from "node:http";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as PortHolder from "../../process/portHolder.ts";
import * as AgentvilleEngine from "../AgentvilleEngine.ts";
import * as AgentvilleProxy from "../AgentvilleProxy.ts";
import { type Call, type Scenario, type ScenarioOptions, startScenario } from "./engineHarness.ts";

/** An answer from the engine, or from the proxy, that is not a success. */
export class CallError extends Schema.TaggedError<CallError>()("CallError", {
  what: Schema.String,
  status: Schema.Number,
  body: Schema.String,
}) {
  override get message() {
    return `${this.what} -> ${this.status} ${this.body}`;
  }
}

const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "agentville-scenario-" }).pipe(
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const layerAuth = EnvironmentAuth.layer.pipe(
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(layerConfig),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const proxyCall = Effect.fn("proxyCall")(function* (engineUrl: string) {
  const services = yield* Layer.build(
    HttpRouter.serve(AgentvilleProxy.routesLayer, {
      disableListenLog: true,
      disableLogger: true,
    }).pipe(
      Layer.provideMerge(
        NodeHttpServer.layer(NodeHttp.createServer, { port: 0, host: "127.0.0.1" }),
      ),
      Layer.provideMerge(
        AgentvilleEngine.layerWithBaseUrl(engineUrl).pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      // The scenarios' engine always runs, so nobody asks who has its port.
      Layer.provide(
        Layer.succeed(PortHolder.PortHolders, {
          find: Effect.fn("PortHolders.find")(() => Effect.succeed(null)),
          isEngine: Effect.fn("PortHolders.isEngine")(() => Effect.succeed(true)),
        }),
      ),
      Layer.provideMerge(layerAuth),
      Layer.provide(layerConfig),
      Layer.provideMerge(FetchHttpClient.layer),
    ),
  );
  const sessions = Context.get(services, SessionStore.SessionStore);
  const session = yield* sessions.issue({
    method: "browser-session-cookie",
    subject: "desktop-bootstrap",
    scopes: [
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
      AuthProvidersManageScope,
      AuthSettingsWriteScope,
    ],
    client: { deviceType: "desktop" },
  });
  const origin = HttpServer.formatAddress(Context.get(services, HttpServer.HttpServer).address);
  const cookie = `${sessions.cookieName}=${session.token}`;
  const call: Call = (method, path, body) =>
    new Promise((resolve, reject) => {
      const request = NodeHttp.request(
        `${origin}/api/agentville${path}`,
        { method, headers: { cookie, origin, "content-type": "application/json" } },
        (response) => {
          const chunks: Array<Buffer> = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            if (response.statusCode === 200) resolve(JSON.parse(text));
            else
              reject(
                new CallError({
                  what: `${method} ${path}`,
                  status: response.statusCode!,
                  body: text,
                }),
              );
          });
        },
      );
      request.on("error", reject);
      request.end(body === undefined ? undefined : JSON.stringify(body));
    });
  return call;
});

/** Starts the world, puts the proxy in front of it, runs `body`, and stops both. */
export const withScenario = (options: ScenarioOptions, body: (s: Scenario) => Promise<void>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const scenario = yield* Effect.acquireRelease(
        Effect.promise(() => startScenario(options)),
        (s) => Effect.promise(() => s.close()),
      );
      scenario.call = yield* proxyCall(scenario.engineUrl);
      yield* Effect.promise(async () => {
        await body(scenario);
        // A program or host nobody faked means the engine reached for something outside the scenario.
        const blocked = scenario.blocked();
        if (blocked) throw new Error(`The engine tried: ${blocked}`);
      });
    }).pipe(Effect.scoped),
  );
