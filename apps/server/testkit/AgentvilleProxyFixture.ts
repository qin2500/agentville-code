/** Agentville Code's engine routes, served for tests with real sessions against any engine URL. */
// oxlint-disable effecttsgo/node-builtin-import -- raw requests (`node:http`) can set Host, Origin and Upgrade.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import * as NodeHttp from "node:http";

import * as AgentvilleEngine from "../src/agentville/AgentvilleEngine.ts";
import * as AgentvilleProxy from "../src/agentville/AgentvilleProxy.ts";
import { hashHumanSecret } from "../src/agentville/humanSecret.ts";
import * as EnvironmentAuth from "../src/auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../src/auth/ServerSecretStore.ts";
import * as SessionStore from "../src/auth/SessionStore.ts";
import * as ServerConfig from "../src/config.ts";
import * as ServerEnvironment from "../src/environment/ServerEnvironment.ts";
import * as ServerHttp from "../src/http.ts";
import * as SqlitePersistence from "../src/persistence/Sqlite.ts";
import * as ManagedPolicy from "../src/policy/ManagedPolicy.ts";
import * as PortHolder from "../src/process/portHolder.ts";

export const ALL_SCOPES: ReadonlyArray<AuthEnvironmentScope> = [
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthTerminalReadScope,
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
];

const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "agentville-proxy-" });

const layerAuth = EnvironmentAuth.layer.pipe(
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(layerConfig),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

export const makeProxyFixture = Effect.fn("makeProxyFixture")(function* (
  engineUrl: string,
  options: {
    readonly humanSecret?: string;
    readonly config?: Partial<ServerConfig.ServerConfig["Service"]>;
    /** Asks the system by default, with the engine's lock in `engineDir`. */
    readonly portHolders?: PortHolder.PortHolders["Service"];
    readonly engineDir?: string;
  } = {},
) {
  const services = yield* Layer.build(
    HttpRouter.serve(
      AgentvilleProxy.routesLayer.pipe(Layer.provide(ServerHttp.layerBrowserApiCors)),
      {
        disableListenLog: true,
        disableLogger: true,
      },
    ).pipe(
      // Not NodeHttpServer.layerTest: its client prefixes every URL with the T3 server's.
      Layer.provideMerge(
        NodeHttpServer.layer(NodeHttp.createServer, { port: 0, host: "127.0.0.1" }),
      ),
      Layer.provideMerge(
        AgentvilleEngine.layerWithBaseUrl(engineUrl).pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Layer.provide(
        options.portHolders
          ? Layer.succeed(PortHolder.PortHolders, options.portHolders)
          : PortHolder.layer.pipe(
              Layer.provide(NodeServices.layer),
              // Never the engine folder of the person who runs the tests.
              Layer.provide(
                Layer.succeed(HostProcess.Environment, {
                  ...process.env,
                  AGENTVILLE_DATA_DIR: options.engineDir ?? "/no-engine-here",
                }),
              ),
            ),
      ),
      Layer.provideMerge(layerAuth),
      Layer.provide(
        Layer.effect(
          ServerConfig.ServerConfig,
          Effect.map(ServerConfig.ServerConfig, (config) => ({
            ...config,
            ...options.config,
            ...(options.humanSecret === undefined
              ? {}
              : { desktopHumanSecretHash: hashHumanSecret(options.humanSecret) }),
          })),
        ).pipe(
          Layer.provide(layerConfig),
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
      // Handlers take HttpClient from the serving context; production provides fetch there too.
      Layer.provideMerge(FetchHttpClient.layer),
    ),
  );
  const auth = Context.get(services, EnvironmentAuth.EnvironmentAuth);
  const sessions = Context.get(services, SessionStore.SessionStore);
  const address = HttpServer.formatAddress(Context.get(services, HttpServer.HttpServer).address);
  const port = Number(new URL(address).port);

  const issue = (scopes: ReadonlyArray<AuthEnvironmentScope>, subject = "desktop-bootstrap") =>
    auth.issueSession({ scopes, subject });

  const send = (
    path: string,
    init: {
      readonly method?: string;
      readonly token?: string;
      readonly headers?: Record<string, string>;
      readonly body?: string;
    } = {},
  ) =>
    Effect.promise(
      () =>
        new Promise<{
          readonly status: number;
          readonly headers: NodeHttp.IncomingHttpHeaders;
          readonly body: string;
        }>((resolve, reject) => {
          const req = NodeHttp.request(
            {
              host: "127.0.0.1",
              port,
              path,
              // The server closes a connection that asked to upgrade, so none is reused.
              agent: false,
              method: init.method ?? "GET",
              headers: {
                ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
                ...init.headers,
              },
            },
            (res) => {
              const chunks: Array<Buffer> = [];
              res.on("data", (chunk: Buffer) => chunks.push(chunk));
              res.on("error", reject);
              res.on("end", () =>
                resolve({
                  status: res.statusCode!,
                  headers: res.headers,
                  body: Buffer.concat(chunks).toString("utf8"),
                }),
              );
            },
          );
          req.on("error", reject);
          req.end(init.body);
        }),
    );

  /** A session as the browser exchange records it: cookie method, client address at issue. */
  const issueBrowser = (
    scopes: ReadonlyArray<AuthEnvironmentScope>,
    subject = "desktop-bootstrap",
    ipAddress?: string,
  ) =>
    sessions.issue({
      method: "browser-session-cookie",
      subject,
      scopes,
      client: { deviceType: "desktop", ...(ipAddress ? { ipAddress } : {}) },
    });
  const cookie = (token: string) => `${sessions.cookieName}=${token}`;

  return { auth, sessions, issue, issueBrowser, cookie, send, port };
});
