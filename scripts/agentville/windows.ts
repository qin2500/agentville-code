#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Standalone Windows launcher CLI runs directly under Node.
// oxlint-disable effecttsgo/global-fetch -- Standalone CLI probes the local engine without an Effect runtime.
/**
 * Agentville Code on Windows (parity I12), behind `Start.cmd`, `Stop.cmd` and `Update.cmd`. Windows
 * has no launchd, so these start and stop the engine; the app only ever attaches to it.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";

import {
  AGENTVILLE_CODE_HOME_DIR_NAME,
  AGENTVILLE_CODE_PRODUCT_NAME,
} from "@t3tools/shared/agentvilleCodeIdentity";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");
const APP_EXE = `${AGENTVILLE_CODE_PRODUCT_NAME}.exe`;
const ENGINE_OWNER = "agentville-code";
const DEFAULT_ENGINE_PORT = 5275;
const POLL_MS = 250;
const ENGINE_START_POLLS = 240;
const APP_CLOSE_POLLS = 40;

type Env = Readonly<Record<string, string | undefined>>;

interface Host {
  readonly env: Env;
  readonly homeDir: string;
  readonly repoRoot: string;
  /** Runs a command to its end; false when it failed. */
  readonly run: (
    command: string,
    args: ReadonlyArray<string>,
    env?: Env,
  ) => { readonly ok: boolean; readonly output: string };
  /** Starts a program that outlives this script. */
  readonly launch: (command: string, args: ReadonlyArray<string>, env: Env) => void;
  readonly log: (line: string) => void;
}

const currentHost: Host = {
  env: process.env,
  homeDir: NodeOS.homedir(),
  repoRoot: REPO_ROOT,
  run: (command, args, env = process.env) => {
    const result = NodeChildProcess.spawnSync(command, [...args], {
      cwd: REPO_ROOT,
      env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
    return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
  },
  launch: (command, args, env) => {
    NodeChildProcess.spawn(command, [...args], { env, detached: true, stdio: "ignore" }).unref();
  },
  log: (line) => void process.stdout.write(`${line}\n`),
};

export function enginePort(env: Env): number {
  const fromUrl = URL.parse(env.AGENTVILLE_ENGINE_URL ?? "")?.port;
  const port = Number(env.AGENTVILLE_PORT || fromUrl || DEFAULT_ENGINE_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`AGENTVILLE_PORT is not a port: ${env.AGENTVILLE_PORT}`);
  }
  return port;
}

/** Where the app's Show Engine Log looks when nothing else names a log. */
function engineLogPath(host: Pick<Host, "env" | "homeDir">): string {
  return (
    host.env.AGENTVILLE_ENGINE_LOG?.trim() ||
    NodePath.join(
      host.env.AGENTVILLE_CODE_HOME?.trim() ||
        NodePath.join(host.homeDir, AGENTVILLE_CODE_HOME_DIR_NAME),
      "userdata",
      "logs",
      "agentville-engine.log",
    )
  );
}

interface EngineAnswer {
  readonly state: string;
  readonly owner: string;
  readonly pid: number;
}

/** The Agentville engine on `port`, or null when nothing or something else answers. */
async function probeEngine(port: number): Promise<EngineAnswer | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/engine`, {
      signal: AbortSignal.timeout(2_000),
    });
    const body = (await response.json()) as Partial<EngineAnswer> & { readonly engine?: string };
    if (body.engine !== "agentville" || !Number.isInteger(body.pid)) return null;
    return { state: body.state ?? "running", owner: body.owner ?? "", pid: body.pid! };
  } catch {
    return null;
  }
}

function portAnswers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = NodeNet.connect({ host: "127.0.0.1", port });
    const done = (answered: boolean) => {
      socket.destroy();
      resolve(answered);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** Starts the checkout's engine with the real homes, unless an engine already answers. */
export async function startEngine(host: Host = currentHost): Promise<void> {
  const port = enginePort(host.env);
  if (await probeEngine(port)) {
    host.log(`The Agentville engine already runs on port ${port}.`);
    return;
  }
  if (await portAnswers(port)) {
    throw new Error(`Another program uses port ${port}. Close it, or set AGENTVILLE_PORT.`);
  }
  const logPath = engineLogPath(host);
  NodeFS.mkdirSync(NodePath.dirname(logPath), { recursive: true });
  const log = NodeFS.openSync(logPath, "a");
  const child = NodeChildProcess.spawn(
    process.execPath,
    [NodePath.join(host.repoRoot, "packages", "agentville-engine", "bin", "engine.mjs")],
    {
      cwd: host.repoRoot,
      // AGENTVILLE_WINDOWS_ACTIONS and every other engine setting pass through.
      env: {
        ...host.env,
        AGENTVILLE_ENGINE_REAL_HOME: "1",
        AGENTVILLE_ENGINE_BRIDGE: "1",
        AGENTVILLE_PORT: String(port),
      },
      detached: true,
      stdio: ["ignore", log, log],
      windowsHide: true,
    },
  );
  NodeFS.closeSync(log);
  child.unref();
  for (let poll = 0; poll < ENGINE_START_POLLS && child.exitCode === null; poll++) {
    const engine = await probeEngine(port);
    if (engine?.state === "running") {
      host.log(`Started the Agentville engine on port ${port}.`);
      return;
    }
    await NodeTimersPromises.setTimeout(POLL_MS);
  }
  throw new Error(`The Agentville engine did not start. See ${logPath}`);
}

/** Ends an engine these scripts started. Another app's engine keeps running. */
export async function stopEngine(
  host: Host = currentHost,
  kill: (pid: number) => void = (pid) => {
    host.run("taskkill", ["/pid", String(pid), "/t", "/f"]);
  },
): Promise<void> {
  const port = enginePort(host.env);
  const engine = await probeEngine(port);
  if (engine === null) return;
  if (engine.owner !== ENGINE_OWNER) {
    host.log(`Left the engine on port ${port} running: Agentville Code did not start it.`);
    return;
  }
  kill(engine.pid);
  host.log(`Stopped the Agentville engine on port ${port}.`);
}

const appIsRunning = (host: Host) =>
  host.run("tasklist", ["/fi", `imagename eq ${APP_EXE}`, "/nh"]).output.includes(APP_EXE);

/** Asks the app to close, as its window's close button does, and ends it if it does not. */
export async function closeApp(host: Host = currentHost, polls = APP_CLOSE_POLLS): Promise<void> {
  if (!appIsRunning(host)) return;
  host.run("taskkill", ["/im", APP_EXE]);
  for (let poll = 0; poll < polls; poll++) {
    await NodeTimersPromises.setTimeout(POLL_MS);
    if (!appIsRunning(host)) return;
  }
  host.run("taskkill", ["/im", APP_EXE, "/t", "/f"]);
}

export const defaultWindowsInstallDir = (host: Pick<Host, "env" | "homeDir">): string =>
  NodePath.join(
    host.env.LOCALAPPDATA || NodePath.join(host.homeDir, "AppData", "Local"),
    "Programs",
    AGENTVILLE_CODE_PRODUCT_NAME,
  );

function findBuiltWindowsApp(host: Pick<Host, "repoRoot">): string | null {
  return (
    ["win-unpacked", "win-arm64-unpacked"]
      .map((name) => NodePath.join(host.repoRoot, "release", name))
      .find((dir) => NodeFS.existsSync(NodePath.join(dir, APP_EXE))) ?? null
  );
}

export function openApp(host: Host = currentHost): void {
  const dir = [defaultWindowsInstallDir(host), findBuiltWindowsApp(host)].find(
    (candidate) => candidate !== null && NodeFS.existsSync(NodePath.join(candidate, APP_EXE)),
  );
  if (!dir) {
    throw new Error(
      "Agentville Code is not built yet. Run: node scripts/agentville/install-desktop.ts --build",
    );
  }
  host.launch(NodePath.join(dir, APP_EXE), [], {
    ...host.env,
    AGENTVILLE_ENGINE_URL: `http://127.0.0.1:${enginePort(host.env)}`,
  });
}

/** A Start Menu entry for `exe`, made by PowerShell because Node cannot write `.lnk` files. */
export function startMenuShortcutScript(exe: string): string {
  const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
  return [
    "$ErrorActionPreference = 'Stop'",
    "$menu = [Environment]::GetFolderPath('Programs')",
    `$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $menu ${quote(`${AGENTVILLE_CODE_PRODUCT_NAME}.lnk`)}))`,
    `$link.TargetPath = ${quote(exe)}`,
    `$link.WorkingDirectory = ${quote(NodePath.dirname(exe))}`,
    "$link.Save()",
  ].join("; ");
}

/** Rust builds only the optional resource monitor, so a machine without it still gets the app. */
export const buildEnv = (hasRust: boolean): Record<string, string> =>
  hasRust ? {} : { T3CODE_DESKTOP_SKIP_RESOURCE_MONITOR: "true" };

/** Copies the unpacked app to the per-user Programs folder and adds it to the Start Menu. */
export function installWindowsApp(
  options: {
    readonly appPath?: string;
    readonly installDir?: string;
    readonly build?: boolean;
    readonly dryRun?: boolean;
  },
  host: Host = currentHost,
): { readonly source: string; readonly destination: string } {
  const destination = NodePath.resolve(options.installDir ?? defaultWindowsInstallDir(host));
  if (options.build && !options.dryRun) {
    const built = host.run(
      process.execPath,
      [
        NodePath.join(host.repoRoot, "scripts", "build-desktop-artifact.ts"),
        "--platform",
        "win",
        "--target",
        "dir",
      ],
      { ...host.env, ...buildEnv(host.run("cargo", ["--version"]).ok) },
    );
    if (!built.ok) throw new Error(`The build failed:\n${built.output.trim()}`);
  }
  const source = options.appPath ? NodePath.resolve(options.appPath) : findBuiltWindowsApp(host);
  if (source === null || !NodeFS.existsSync(NodePath.join(source, APP_EXE))) {
    if (options.dryRun && options.build) {
      return { source: NodePath.join(host.repoRoot, "release", "win-unpacked"), destination };
    }
    throw new Error(`Could not find ${APP_EXE}. Pass --app <win-unpacked folder> or --build.`);
  }
  if (options.dryRun) return { source, destination };

  // Copied beside the installed app and swapped in, so a failed copy leaves that app working.
  const incoming = `${destination}.new`;
  const previous = `${destination}.old`;
  NodeFS.rmSync(incoming, { recursive: true, force: true });
  NodeFS.rmSync(previous, { recursive: true, force: true });
  NodeFS.cpSync(source, incoming, { recursive: true });
  // Read by the app to know which checkout to update (I10).
  NodeFS.writeFileSync(
    NodePath.join(incoming, "resources", "agentville-repo-path"),
    `${host.repoRoot}\n`,
  );
  try {
    if (NodeFS.existsSync(destination)) NodeFS.renameSync(destination, previous);
  } catch {
    // Windows keeps the folder of a running program in place.
    NodeFS.rmSync(incoming, { recursive: true, force: true });
    throw new Error("Agentville Code is still open. Run Stop.cmd, then install again.");
  }
  NodeFS.renameSync(incoming, destination);
  NodeFS.rmSync(previous, { recursive: true, force: true });
  const shortcut = host.run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    startMenuShortcutScript(NodePath.join(destination, APP_EXE)),
  ]);
  if (!shortcut.ok) host.log(`Could not add a Start Menu entry: ${shortcut.output.trim()}`);
  return { source, destination };
}

/** Pulls, rebuilds and reinstalls with everything closed, because Windows locks files in use. */
export async function update(host: Host = currentHost): Promise<boolean> {
  await closeApp(host);
  await stopEngine(host);
  let ok = true;
  // Each step is its own process, so it runs the code the update brought in.
  for (const args of [
    ["update.ts", "apply"],
    ["install-desktop.ts", "--build"],
  ]) {
    const [script, ...rest] = args;
    const step = host.run(process.execPath, [
      NodePath.join(host.repoRoot, "scripts", "agentville", script!),
      ...rest,
    ]);
    if (step.output.trim()) host.log(step.output.trim());
    if (!step.ok) {
      ok = false;
      break;
    }
  }
  // Also after a failed update: the app from before it still works.
  const started = host.run(process.execPath, [
    NodePath.join(host.repoRoot, "scripts", "agentville", "windows.ts"),
    "start",
  ]);
  if (started.output.trim()) host.log(started.output.trim());
  return ok && started.ok;
}

if (import.meta.main) {
  try {
    const command = process.argv[2];
    if (command === "start") {
      await startEngine();
      openApp();
    } else if (command === "stop") {
      await closeApp();
      await stopEngine();
    } else if (command === "update") {
      if (!(await update())) process.exitCode = 1;
    } else {
      throw new Error("Usage: node scripts/agentville/windows.ts <start|stop|update>");
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
