/** Agent-pushed notices on a throwaway engine (never port 5275), sent as agents send them. */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test beside a non-Effect engine.
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { startDevEngine, type DevEngine } from "../terminal/testing/devEngine";

const isWindows = NodeOS.type() === "Windows_NT";
const tools = NodeURL.fileURLToPath(
  new URL("../../../../../packages/agentville-engine/upstream/tools/", import.meta.url),
);
const run = NodeUtil.promisify(NodeChildProcess.execFile);
let engine: DevEngine;
beforeAll(async () => {
  engine = await startDevEngine();
});
afterAll(() => engine?.dispose());

it.skipIf(isWindows)(
  "[parity:E4] notify.mjs and `agentville notify` put a notice on the agent until it is opened",
  async () => {
    const id = `claude-code:${engine.ids.boss}`;
    const notice = async () =>
      (
        (await (await engine.request("/agents")).json()) as {
          agents: { id: string; notice?: { message: string; title: string } | null }[];
        }
      ).agents.find((a) => a.id === id)?.notice ?? null;
    const notify = (script: string, args: string[]) =>
      run(process.execPath, [tools + script, ...args], {
        env: {
          PATH: engine.env.PATH!,
          AGENTVILLE_PORT: String(engine.port),
          CLAUDE_CODE_SESSION_ID: engine.ids.boss!,
        },
      });
    const clear = () =>
      engine.request("/notify/clear", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });

    await notify("notify.mjs", ["Build finished", "--title", "Release"]);
    expect(await notice()).toMatchObject({ message: "Build finished", title: "Release" });
    expect((await clear()).status).toBe(200);
    expect(await notice()).toBeNull();

    await notify("agentville.mjs", ["notify", "Ready for review"]);
    expect(await notice()).toMatchObject({ message: "Ready for review" });

    await expect(notify("notify.mjs", ["x", "--session", "nobody"])).rejects.toMatchObject({
      stderr: expect.stringContaining("no Agentville agent matches this session"),
    });
  },
);
