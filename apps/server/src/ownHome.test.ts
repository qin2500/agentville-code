/**
 * Where a real server keeps its data: in this app's folder whatever is set for T3 Code, and never in
 * the account's own folder during a test run.
 */
// oxlint-disable effecttsgo/node-builtin-import -- starts the real server as a child process.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterAll, describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { vi } from "vite-plus/test";

import { testRunHomeRefusal } from "./os-jank.ts";

const BIN = NodeURL.fileURLToPath(new URL("./bin.ts", import.meta.url));

describe("the server's data folder", () => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-own-home-")),
  );
  afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

  const freePort = async () => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1");
    await NodeEvents.EventEmitter.once(server, "listening");
    const { port } = server.address() as NodeNet.AddressInfo;
    server.close();
    return port;
  };

  it.each([
    { set: "T3CODE_HOME only", own: undefined, folder: ".agentville-code", notices: 1 },
    { set: "both", own: "avcode", folder: "avcode", notices: 0 },
  ])("avcode serve ignores T3CODE_HOME with $set set", async ({ own, folder, notices }) => {
    const home = NodeFS.mkdtempSync(NodePath.join(root, "home-"));
    const t3 = NodePath.join(home, "t3");
    const port = await freePort();
    const record = NodePath.join(home, folder, "userdata/server-runtime.json");
    let output = "";
    const server = NodeChildProcess.spawn(
      process.execPath,
      [BIN, "serve", "--host", "127.0.0.1", "--port", String(port), "--no-browser"],
      {
        cwd: home,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          USERPROFILE: home,
          TMPDIR: NodeOS.tmpdir(),
          TEMP: NodeOS.tmpdir(),
          SystemRoot: process.env.SystemRoot,
          SHELL: "/bin/sh",
          T3CODE_TELEMETRY_ENABLED: "false",
          AGENTVILLE_ENGINE_URL: "http://127.0.0.1:9",
          T3CODE_HOME: t3,
          ...(own === undefined ? {} : { AGENTVILLE_CODE_HOME: NodePath.join(home, own) }),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    try {
      for (const stream of [server.stdout, server.stderr]) {
        stream.on("data", (chunk: Buffer) => (output += chunk.toString()));
      }
      await vi.waitFor(
        () => {
          if (server.exitCode !== null) throw new Error(`The server exited:\n${output}`);
          // It comes only after the server answers.
          if (!NodeFS.existsSync(record)) throw new Error(`No runtime record yet:\n${output}`);
        },
        { timeout: 60_000, interval: 250 },
      );
      expect(JSON.parse(NodeFS.readFileSync(record, "utf8"))).toMatchObject({ port });
      expect(NodeFS.existsSync(t3)).toBe(false);
      expect(output.split("T3CODE_HOME is set").length - 1).toBe(notices);
    } finally {
      if (server.exitCode === null) {
        server.kill();
        await NodeEvents.EventEmitter.once(server, "exit");
      }
    }
  });

  it.effect("is never the account's own during a test run", () =>
    Effect.gen(function* () {
      const own = NodePath.join("/Users/alice", ".agentville-code");
      const refusal = (baseDir: string, env: NodeJS.ProcessEnv) =>
        testRunHomeRefusal(baseDir, () => "/Users/alice").pipe(
          Effect.provideService(HostProcess.Environment, env),
          Effect.provide(NodeServices.layer),
        );
      for (const env of [
        { VITEST: "true" },
        { AGENTVILLE_TEST: "1" },
        { AGENTVILLE_HEADLESS_TEST: "1" },
      ]) {
        expect(yield* refusal(own, env)).toContain(
          "Set AGENTVILLE_CODE_HOME to a temporary folder.",
        );
        expect(yield* refusal("/tmp/run", env)).toBeUndefined();
      }
      expect(yield* refusal(own, {})).toBeUndefined();
    }),
  );

  // If the refusal broke, this server would open the folder. So that is never the account's real one:
  // HOME is a throwaway folder, and so is what the system says is the account's home.
  it("makes a check script that forgot its folder fail before it opens anything", async () => {
    const home = NodeFS.mkdtempSync(NodePath.join(root, "account-"));
    const accountHome = NodePath.join(root, "account-home.mjs");
    NodeFS.writeFileSync(
      accountHome,
      `import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
const real = os.userInfo;
os.userInfo = (options) => ({ ...real(options), homedir: ${JSON.stringify(home)} });
syncBuiltinESMExports();
`,
    );
    const result = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--import",
        NodeURL.pathToFileURL(accountHome).href,
        BIN,
        "serve",
        "--port",
        String(await freePort()),
        "--no-browser",
      ],
      {
        cwd: root,
        // As `scripts/smoke-desktop-app.ts` does, which keeps the HOME it was started with.
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          XDG_CONFIG_HOME: undefined,
          AGENTVILLE_CODE_HOME: undefined,
          AGENTVILLE_ENGINE_URL: "http://127.0.0.1:9",
          VITEST: "",
          AGENTVILLE_TEST: "1",
        },
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    const data = NodePath.join(home, ".agentville-code");
    expect(NodeFS.existsSync(data)).toBe(false);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain(`does not open ${data}`);
  });
});
