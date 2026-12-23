import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { isolatedEnv } from "../scripts/isolate.mjs";

const launcher = NodeURL.fileURLToPath(new URL("../bin/engine.mjs", import.meta.url));
const cleanups = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const freePort = () =>
  new Promise((resolve) => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/**
 * The launch Agentville Code uses for a real engine, with every home it could read in a temporary
 * folder and upstream's test mode on (no keychain, no account actions).
 */
async function launchRealHome(prepare) {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avcode-datadir-")),
  );
  cleanups.push(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  const { AGENTVILLE_DATA_DIR: _, ...env } = isolatedEnv(process.env, root);
  const config = env.XDG_CONFIG_HOME;
  NodeFS.mkdirSync(config, { recursive: true });
  prepare(config);
  const port = await freePort();
  const engine = NodeChildProcess.spawn(process.execPath, [launcher], {
    env: { ...env, AGENTVILLE_ENGINE_REAL_HOME: "1", AGENTVILLE_PORT: String(port) },
  });
  let output = "";
  engine.stderr.on("data", (chunk) => (output += chunk));
  cleanups.push(async () => {
    if (engine.exitCode !== null) return;
    const exited = new Promise((resolve) => engine.once("exit", resolve));
    engine.kill();
    await exited;
  });
  await new Promise((resolve, reject) => {
    engine.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes("Agentville running at")) resolve();
    });
    engine.once("exit", () => reject(new Error(output)));
  });
  const info = await (await fetch(`http://127.0.0.1:${port}/api/engine`)).json();
  return { config, info, output: () => output };
}

const write = (config, folder, value) => {
  const dir = NodePath.join(config, folder);
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  NodeFS.writeFileSync(NodePath.join(dir, "kept.json"), value);
};
const read = (config, folder) =>
  NodeFS.readFileSync(NodePath.join(config, folder, "kept.json"), "utf8");

describe("real-home launch without a data dir", () => {
  it("[parity:I13] moves the data from the old folder name once, at startup", async () => {
    const { config, info, output } = await launchRealHome((dir) => write(dir, "village-ai", "old"));
    expect(info.state).toBe("running");
    expect(read(config, "agentville")).toBe("old");
    expect(NodeFS.existsSync(NodePath.join(config, "village-ai"))).toBe(false);
    expect(output()).toContain("Moved Agentville's data from");
  });

  it("[parity:I13] never overwrites data that already has the new name", async () => {
    const { config, output } = await launchRealHome((dir) => {
      write(dir, "village-ai", "old");
      write(dir, "agentville", "new");
    });
    expect(read(config, "agentville")).toBe("new");
    expect(read(config, "village-ai")).toBe("old");
    expect(output()).not.toContain("Moved Agentville's data");
  });

  it("[parity:I13] still needs a data dir for an isolated engine", () => {
    const { AGENTVILLE_DATA_DIR: _, ...env } = isolatedEnv(process.env, NodeOS.tmpdir());
    const run = NodeChildProcess.spawnSync(process.execPath, [launcher], {
      env: { ...env, AGENTVILLE_PORT: "1" },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("set AGENTVILLE_DATA_DIR.");
  });
});
