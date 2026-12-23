// oxlint-disable effecttsgo/node-builtin-import -- A fake engine on a loopback port, and this user's home.
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ENGINE_API_VERSION } from "@t3tools/agentville-contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { makeClaudeAuth } from "../provider/ClaudeAuth.ts";
import {
  claudeSignInRefusal,
  MANAGED_BY_AGENTVILLE,
  UNCHECKED,
  usesDefaultClaudeHome,
} from "./AgentvilleBridgeAuthGuard.ts";

interface FakeEngine {
  readonly baseUrl: string;
  readonly paths: Array<string>;
}

/** Answers like an engine: `/api/engine`, then `/api/accounts` with `accounts` (or a status). */
const fakeEngine = (accounts: ReadonlyArray<unknown> | number, info: object = {}) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<FakeEngine & { readonly server: NodeHttp.Server }>((resolve) => {
          const paths: Array<string> = [];
          const server = NodeHttp.createServer((req, res) => {
            paths.push(`${req.method} ${req.url}`);
            const json = (status: number, body: unknown) => {
              res.writeHead(status, { "content-type": "application/json" });
              res.end(JSON.stringify(body));
            };
            if (req.url === "/api/engine") {
              return json(200, {
                engine: "agentville",
                state: "running",
                version: "1",
                apiVersion: ENGINE_API_VERSION,
                ...info,
              });
            }
            if (req.url === "/api/accounts") {
              return typeof accounts === "number"
                ? json(accounts, { error: "no" })
                : json(200, { accounts, pool: { available: false } });
            }
            json(404, {});
          });
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address ? address.port : 0;
            resolve({ baseUrl: `http://127.0.0.1:${port}`, paths, server });
          });
        }),
    ),
    ({ server }) => Effect.promise(() => new Promise<void>((done) => server.close(() => done()))),
  );

const home = "/home/someone";
const ACCOUNT = { id: "acct-0001", label: "Work" };

it("only the user's default Claude home is guarded", () => {
  assert.isTrue(usesDefaultClaudeHome({}, home));
  assert.isTrue(usesDefaultClaudeHome({ HOME: home }, home));
  assert.isTrue(usesDefaultClaudeHome({ CLAUDE_CONFIG_DIR: `${home}/.claude/` }, home));
  assert.isFalse(usesDefaultClaudeHome({ CLAUDE_CONFIG_DIR: `${home}/.claude-work` }, home));
  assert.isFalse(usesDefaultClaudeHome({ HOME: "/tmp/elsewhere" }, home));
});

it.live("T3 sign-in and sign-out are refused while the engine keeps saved accounts", () =>
  Effect.gen(function* () {
    const refusal = (baseUrl: string, environment: NodeJS.ProcessEnv = {}) =>
      claudeSignInRefusal({ environment, home, baseUrl });

    const saved = yield* fakeEngine([ACCOUNT]);
    assert.strictEqual(yield* refusal(saved.baseUrl), MANAGED_BY_AGENTVILLE);
    assert.deepStrictEqual(saved.paths, ["GET /api/engine", "GET /api/accounts"]);
    // Its own Claude home: never asked.
    const before = saved.paths.length;
    assert.isUndefined(yield* refusal(saved.baseUrl, { CLAUDE_CONFIG_DIR: "/tmp/other" }));
    assert.strictEqual(saved.paths.length, before);

    assert.isUndefined(yield* refusal((yield* fakeEngine([])).baseUrl), "no saved accounts");
    assert.isUndefined(yield* refusal((yield* fakeEngine(501)).baseUrl), "accounts off there");
    assert.strictEqual(yield* refusal((yield* fakeEngine(500)).baseUrl), UNCHECKED);
    const other = yield* fakeEngine([ACCOUNT], { apiVersion: ENGINE_API_VERSION + 1 });
    assert.isUndefined(yield* refusal(other.baseUrl), "not an engine this fork attaches to");
    assert.isUndefined(yield* refusal("http://127.0.0.1:1"), "nothing listens");
  }).pipe(Effect.scoped),
);

it.live("ClaudeAuth refuses sign-out and sign-in before running the CLI", () =>
  Effect.gen(function* () {
    const engine = yield* fakeEngine([ACCOUNT]);
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "agentville-claude-auth-" });
    const ran = `${dir}/ran`;
    yield* fs.writeFileString(`${dir}/claude`, `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
    const controller = yield* makeClaudeAuth({
      instanceId: ProviderInstanceId.make("claudeAgent"),
      credentialKey: "claude:home:default",
      binaryPath: `${dir}/claude`,
      // The default home: this user's, as the server runs it.
      environment: { PATH: "/usr/bin:/bin", HOME: NodeOS.homedir() },
      onChanged: Effect.void,
    });
    const engineSetting = ConfigProvider.layer(
      ConfigProvider.fromEnvRecord({ AGENTVILLE_ENGINE_URL: engine.baseUrl }),
    );
    const out = yield* controller
      .logout(Effect.void)
      .pipe(Effect.flip, Effect.provide(engineSetting));
    assert.include(JSON.stringify(out), MANAGED_BY_AGENTVILLE);
    assert.isFalse(yield* fs.exists(ran), "the CLI never ran");
    assert.deepInclude(engine.paths, "GET /api/accounts");
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
