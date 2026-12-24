// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- drives the Windows launcher with real files, ports and processes
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, describe, it, vi } from "@effect/vitest";

import { isolatedEnv } from "../../packages/agentville-engine/scripts/isolate.mjs";
import {
  closeApp,
  defaultWindowsInstallDir,
  enginePort,
  installWindowsApp,
  openApp,
  startEngine,
  startMenuShortcutScript,
  stopEngine,
  update,
} from "./windows.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const EXE = "Agentville Code.exe";
const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir() {
  const dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-win-")));
  cleanups.push(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeHost(
  options: {
    readonly env?: Record<string, string | undefined>;
    readonly run?: (command: string, args: ReadonlyArray<string>) => boolean | string;
  } = {},
) {
  const dir = tempDir();
  const ran: string[] = [];
  const launched: Array<{
    readonly command: string;
    readonly env: Readonly<Record<string, string | undefined>>;
  }> = [];
  const logged: string[] = [];
  return {
    dir,
    ran,
    launched,
    logged,
    host: {
      env: { LOCALAPPDATA: NodePath.join(dir, "local"), ...options.env },
      homeDir: NodePath.join(dir, "home"),
      repoRoot: NodePath.join(dir, "checkout"),
      run: (command: string, args: ReadonlyArray<string>) => {
        ran.push([command === process.execPath ? "node" : command, ...args].join(" "));
        const answer = options.run?.(command, args) ?? true;
        return typeof answer === "string"
          ? { ok: true, output: answer }
          : { ok: answer, output: "" };
      },
      launch: (
        command: string,
        _args: ReadonlyArray<string>,
        env: Readonly<Record<string, string | undefined>>,
      ) => void launched.push({ command, env }),
      log: (line: string) => void logged.push(line),
    },
  };
}

function buildApp(dir: string, version = "new") {
  NodeFS.mkdirSync(NodePath.join(dir, "resources"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, EXE), version);
}

async function listen(answer: unknown) {
  const server = NodeHttp.createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => void server.close(() => resolve())));
  return (server.address() as NodeNet.AddressInfo).port;
}

async function freePort() {
  const server = NodeHttp.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as NodeNet.AddressInfo;
  await new Promise<void>((resolve) => void server.close(() => resolve()));
  return port;
}

const answers = async (port: number) => {
  try {
    return (await (await fetch(`http://127.0.0.1:${port}/api/engine`)).json()) as {
      readonly owner: string;
      readonly state: string;
    };
  } catch {
    return null;
  }
};

describe("Agentville Code on Windows", () => {
  it("[parity:I12] starts the checkout's engine once and stops it again", async () => {
    const dir = tempDir();
    const port = await freePort();
    // Every home in a temporary folder and upstream's test mode on; no data dir, as Start.cmd has.
    const { AGENTVILLE_DATA_DIR: _, ...env } = isolatedEnv(process.env, dir);
    const { host, logged } = fakeHost();
    const real = {
      ...host,
      env: { ...env, AGENTVILLE_PORT: String(port) },
      homeDir: NodePath.join(dir, "home"),
      repoRoot: ROOT,
    };
    const kill = (pid: number) => void process.kill(pid);
    cleanups.push(() => stopEngine(real, kill));

    await startEngine(real);
    const engine = await answers(port);
    assert.strictEqual(engine?.state, "running");
    assert.strictEqual(engine?.owner, "agentville-code");
    const log = NodePath.join(dir, "home/.agentville-code/userdata/logs/agentville-engine.log");
    assert.include(NodeFS.readFileSync(log, "utf8"), "Agentville running at");

    await startEngine(real);
    assert.deepStrictEqual(logged, [
      `Started the Agentville engine on port ${port}.`,
      `The Agentville engine already runs on port ${port}.`,
    ]);

    await stopEngine(real, kill);
    await vi.waitFor(async () => assert.isNull(await answers(port)), 5_000);
  });

  it("[parity:I12] never stops another app's engine or takes over a used port", async () => {
    const killed: number[] = [];
    const theirs = await listen({ engine: "agentville", owner: "agentville", pid: 41 });
    await stopEngine(fakeHost({ env: { AGENTVILLE_PORT: String(theirs) } }).host, (pid) => {
      killed.push(pid);
    });
    const ours = await listen({ engine: "agentville", owner: "agentville-code", pid: 42 });
    await stopEngine(fakeHost({ env: { AGENTVILLE_PORT: String(ours) } }).host, (pid) => {
      killed.push(pid);
    });
    assert.deepStrictEqual(killed, [42]);

    const other = await listen({ hello: "world" });
    const message = await startEngine(
      fakeHost({ env: { AGENTVILLE_PORT: String(other) } }).host,
    ).then(
      () => "started",
      (error: Error) => error.message,
    );
    assert.match(message, /Another program uses port/);
  });

  it("[parity:I12] takes the engine port from the same settings as the app", () => {
    assert.strictEqual(enginePort({}), 5275);
    assert.strictEqual(enginePort({ AGENTVILLE_ENGINE_URL: "http://127.0.0.1:5300" }), 5300);
    assert.strictEqual(enginePort({ AGENTVILLE_PORT: "5301" }), 5301);
    assert.throws(() => enginePort({ AGENTVILLE_PORT: "none" }), /not a port/);
  });

  it("[parity:I12] opens the installed app, else the built one, on the engine's port", () => {
    const { host, launched } = fakeHost({ env: { AGENTVILLE_PORT: "5301" } });
    assert.throws(() => openApp(host), /not built yet/);
    const built = NodePath.join(host.repoRoot, "release/win-unpacked");
    buildApp(built);
    openApp(host);
    const installed = defaultWindowsInstallDir(host);
    buildApp(installed);
    openApp(host);
    assert.deepStrictEqual(
      launched.map(({ command }) => command),
      [NodePath.join(built, EXE), NodePath.join(installed, EXE)],
    );
    assert.strictEqual(launched[0]?.env.AGENTVILLE_ENGINE_URL, "http://127.0.0.1:5301");
  });

  it("[parity:I12] asks the app to close and ends it only when it stays open", async () => {
    let polls = 0;
    const closes = fakeHost({
      run: (command) => (command === "tasklist" ? (polls++ === 0 ? EXE : "INFO: none") : true),
    });
    await closeApp(closes.host, 4);
    assert.deepStrictEqual(
      closes.ran.filter((line) => line.startsWith("taskkill")),
      [`taskkill /im ${EXE}`],
    );
    const stays = fakeHost({ run: (command) => (command === "tasklist" ? EXE : true) });
    await closeApp(stays.host, 1);
    assert.deepStrictEqual(
      stays.ran.filter((line) => line.startsWith("taskkill")),
      [`taskkill /im ${EXE}`, `taskkill /im ${EXE} /t /f`],
    );
  });

  it("[parity:I8] [parity:I12] builds, installs over an older copy and adds a Start Menu entry", () => {
    const { host, ran, dir } = fakeHost({
      run: (_command, args) => {
        if (args[0]?.endsWith("build-desktop-artifact.ts")) {
          buildApp(NodePath.join(dir, "checkout/release/win-unpacked"));
        }
        return true;
      },
    });
    const installDir = defaultWindowsInstallDir(host);
    buildApp(installDir, "old");
    NodeFS.writeFileSync(NodePath.join(installDir, "left-over.dll"), "");

    installWindowsApp({ build: true }, host);

    assert.strictEqual(installDir, NodePath.join(dir, "local/Programs/Agentville Code"));
    assert.strictEqual(NodeFS.readFileSync(NodePath.join(installDir, EXE), "utf8"), "new");
    assert.isFalse(NodeFS.existsSync(NodePath.join(installDir, "left-over.dll")));
    assert.strictEqual(
      NodeFS.readFileSync(NodePath.join(installDir, "resources/agentville-repo-path"), "utf8"),
      `${host.repoRoot}\n`,
    );
    assert.strictEqual(ran[0], "cargo --version");
    assert.deepStrictEqual(NodeFS.readdirSync(NodePath.dirname(installDir)), ["Agentville Code"]);
    assert.match(ran[1]!, /build-desktop-artifact\.ts --platform win --target dir$/);
    assert.match(ran[2]!, /^powershell\.exe .*CreateShortcut/);
  });

  it("[parity:I12] shows the whole output of a build that failed", () => {
    const { host } = fakeHost();
    const output = `The real cause\n${"    at a stack frame\n".repeat(100)}`;
    assert.throws(
      () => installWindowsApp({ build: true }, { ...host, run: () => ({ ok: false, output }) }),
      /^The build failed:\nThe real cause\n/,
    );
  });

  it("[parity:I12] quotes the install folder for PowerShell", () => {
    assert.include(
      startMenuShortcutScript(NodePath.join("O'Neil; exit", EXE)),
      `$link.TargetPath = '${NodePath.join("O''Neil; exit", EXE)}'`,
    );
  });

  it("[parity:I12] updates with everything closed and opens the app again even after a failure", async () => {
    const port = await freePort();
    const { host, ran } = fakeHost({
      env: { AGENTVILLE_PORT: String(port) },
      run: (command, args) =>
        command === "tasklist" ? "INFO: none" : !args[0]?.endsWith("update.ts"),
    });
    assert.isFalse(await update(host));
    assert.deepStrictEqual(
      ran.map((line) => line.replace(/^node .*[\\/]/, "")),
      [`tasklist /fi imagename eq ${EXE} /nh`, "update.ts apply", "windows.ts start"],
    );
  });

  it.runIf(NodePath.sep === "\\")("[parity:I12] writes a working Start Menu entry", () => {
    const dir = tempDir();
    const script = startMenuShortcutScript(NodePath.join(dir, EXE)).replace(
      "[Environment]::GetFolderPath('Programs')",
      `'${dir}'`,
    );
    const made = NodeChildProcess.spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8" },
    );
    assert.strictEqual(made.status, 0, made.stderr);
    assert.isTrue(NodeFS.existsSync(NodePath.join(dir, "Agentville Code.lnk")));
  });
});
