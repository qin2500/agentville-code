import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { dataDirProblem, isolatedEnv, realHomeProblem } from "../scripts/isolate.mjs";
import { IDS, makeHome } from "../upstream/test/fixtures/make-home.mjs";

const launcher = NodeURL.fileURLToPath(new URL("../bin/engine.mjs", import.meta.url));
const trace = new URL("./fs-trace.mjs", import.meta.url).href;

const temp = NodeFS.realpathSync(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avcode-launcher-")),
);
// Stands in for the user's home; `data` is what the engine is given.
const home = NodePath.join(temp, "home");
const data = NodePath.join(temp, "data");
const log = NodePath.join(temp, "trace.log");

afterAll(() => NodeFS.rmSync(temp, { recursive: true, force: true }));

const freePort = () =>
  new Promise((resolve) => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Path, size and mtime of everything under `dir`. */
const snapshot = (dir) =>
  NodeFS.readdirSync(dir, { recursive: true })
    .map((name) => {
      const stat = NodeFS.statSync(NodePath.join(dir, name));
      return `${name} ${stat.size} ${stat.mtimeMs}`;
    })
    .sort();

describe("isolated launch", () => {
  let engine;
  let port;
  let before;
  let output = "";
  let agents;
  let vpnSetup;

  beforeAll(async () => {
    // The "real" setup: sessions, credentials and data that must stay unseen.
    makeHome(NodePath.join(temp, "seed"));
    NodeFS.cpSync(NodePath.join(temp, "seed", "claude"), NodePath.join(home, ".claude"), {
      recursive: true,
    });
    NodeFS.cpSync(NodePath.join(temp, "seed", "codex"), NodePath.join(home, ".codex"), {
      recursive: true,
    });
    for (const file of [
      ".claude.json",
      ".claude/.credentials.json",
      ".gemini/oauth_creds.json",
      ".config/agentville/accounts.json",
    ]) {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(home, file)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(home, file), "{}");
    }
    before = snapshot(home);

    // Sessions inside the data dir, which the engine must see. Written before it first scans.
    makeHome(data);

    port = await freePort();
    NodeFS.writeFileSync(log, "");
    engine = NodeChildProcess.spawn(process.execPath, ["--import", trace, launcher], {
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        FS_TRACE_LOG: log,
        AGENTVILLE_PORT: String(port),
        AGENTVILLE_DATA_DIR: data,
        // Inherited settings that point at the real setup must be ignored.
        AGENTVILLE_CLAUDE_HOME: NodePath.join(home, ".claude"),
        CLAUDE_CONFIG_DIR: NodePath.join(home, ".claude"),
        CODEX_HOME: NodePath.join(home, ".codex"),
        XDG_CONFIG_HOME: NodePath.join(home, ".config"),
        // Would turn on the samplers, and with them the DNS auto-heal.
        AGENTVILLE_SAMPLE_MS: "1000",
      },
    });
    engine.stdout.on("data", (chunk) => (output += chunk));
    engine.stderr.on("data", (chunk) => (output += chunk));

    await new Promise((resolve, reject) => {
      engine.stdout.on("data", () => output.includes("Agentville running at") && resolve());
      engine.once("exit", () => reject(new Error(output)));
    });
    const get = async (path) => (await fetch(`http://127.0.0.1:${port}${path}`)).json();
    agents = (await get("/api/agents")).agents;
    await get("/api/account");
    await get("/api/vpn");
    const origin = `http://127.0.0.1:${port}`;
    const headers = { origin, "x-agentville-ui": "1", "content-type": "application/json" };
    vpnSetup = await fetch(`${origin}/api/vpn/setup`, { method: "POST", headers, body: "{}" });
  });

  afterAll(async () => {
    if (!engine || engine.exitCode !== null) return;
    const exited = new Promise((resolve) => engine.once("exit", resolve));
    engine.kill();
    await exited;
  });

  const traced = (kind) =>
    NodeFS.readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line.startsWith(`${kind} `))
      .map((line) => line.slice(kind.length + 1));

  it("sees the sessions under the data dir", () => {
    expect(
      agents?.some((agent) => agent.id === `claude-code:${IDS.boss}`),
      output,
    ).toBe(true);
  });

  it("reads and writes nothing under the home it was started with", () => {
    // The data dir guard resolves the home folder itself; nothing inside it may be touched.
    const touched = traced("fs").filter((path) => path.startsWith(home + NodePath.sep));
    expect(touched).toEqual([]);
    expect(snapshot(home)).toEqual(before);
  });

  it("stays out of the account's real Claude, Codex, Gemini and Agentville folders", () => {
    const real = NodeOS.userInfo().homedir;
    const folders = [".claude", ".codex", ".gemini", ".config/agentville"].map((name) =>
      NodePath.join(real, name),
    );
    const touched = traced("fs").filter((path) =>
      folders.some((folder) => path === folder || path.startsWith(folder + NodePath.sep)),
    );
    expect(touched).toEqual([]);
    expect(traced("fs").some((path) => path.startsWith(NodePath.join(data, "claude")))).toBe(true);
  });

  it("never calls the keychain or a user-installed CLI", () => {
    const programs = traced("run").filter((program) => /security|claude|codex|agy/.test(program));
    expect(programs).toEqual([]);
  });

  it("changes nothing machine-wide: no DNS auto-heal, sudo, VPN or app launches", () => {
    const timers = traced("timer");
    expect(timers.length).toBeGreaterThan(0);
    expect(timers.filter((callback) => callback.includes("dnsHeal"))).toEqual([]);
    expect(vpnSetup.status).toBe(409);
    const changers =
      /(^|\/)(sudo|dscacheutil|open|osascript|tccutil|codesign|xcrun|xcode-select|launchctl|networksetup)$/;
    expect(traced("run").filter((program) => changers.test(program))).toEqual([]);
  });

  it("installs no skills", () => {
    const skills = NodePath.join(data, "claude", "skills");
    const files = NodeFS.readdirSync(skills, { recursive: true }).filter((name) =>
      NodeFS.statSync(NodePath.join(skills, name)).isFile(),
    );
    expect(files).toEqual([]);
  });
});

describe("guards", () => {
  it("puts every home the engine reads under the data dir", () => {
    const env = isolatedEnv({ HOME: home, AGENTVILLE_CLAUDE_BIN: "/opt/claude" }, data);
    for (const key of [
      "HOME",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "XDG_CONFIG_HOME",
      "XDG_RUNTIME_DIR",
      "CLAUDE_CONFIG_DIR",
      "CODEX_HOME",
      "AGENTVILLE_DATA_DIR",
      "AGENTVILLE_CLAUDE_HOME",
      "AGENTVILLE_CODEX_HOME",
      "AGENTVILLE_AGY_HOME",
      "AGENTVILLE_FLEET_SOCKET_ROOT",
    ]) {
      expect(env[key] === data || env[key].startsWith(data + NodePath.sep), key).toBe(true);
    }
    expect(env.AGENTVILLE_TEST).toBe("1");
    expect(env.AGENTVILLE_CLAUDE_BIN).toBeUndefined();
  });

  it("rejects a data dir that is part of the real setup", () => {
    for (const path of [".config/agentville", ".claude/engine", "."]) {
      expect(dataDirProblem(NodePath.join(home, path), [home]), path).not.toBeNull();
    }
    expect(dataDirProblem(data, [home])).toBeNull();
  });

  it("refuses a real-home start while port 5275 is taken", async () => {
    expect(await realHomeProblem("5275", async () => true)).toMatch(/5275/);
    expect(await realHomeProblem("5275", async () => false)).toBeNull();
    expect(await realHomeProblem("5300", async () => true)).toBeNull();
  });
});
