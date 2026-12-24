/**
 * A real vendored engine for tests, on fixture homes in a throwaway folder. It cannot reach the
 * real Claude, Codex, Gemini or Agentville setup: the environment is built from nothing, every
 * home is inside the sandbox, the only CLIs it can find are the fixture fakes, and it never
 * listens on the live engine's port. It exits when this process does.
 */
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/global-date, effecttsgo/global-timers, t3code/no-global-process-runtime -- a Node test helper with no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { blockSkillInstall, isolatedEnv, LIVE_PORT } from "../scripts/isolate.mjs";

export const UPSTREAM = NodeURL.fileURLToPath(new URL("../upstream/", import.meta.url));

/** Loads a file of the vendored engine (its test fixtures are plain JavaScript). */
export const upstreamModule = <T>(file: string): Promise<T> =>
  import(NodeURL.pathToFileURL(NodePath.join(UPSTREAM, file)).href) as Promise<T>;

/** Records as a CLI's transcript holds them. */
export const jsonl = (records: ReadonlyArray<unknown>) =>
  records.map((record) => `${JSON.stringify(record)}\n`).join("");

/** Exits with the test process, also when that is killed outright: its stdin closes. */
const WATCHDOG = `process.stdin.on('end', () => process.exit(0)); process.stdin.on('error', () => process.exit(0)); process.stdin.resume(); await import(${JSON.stringify(NodeURL.pathToFileURL(NodePath.join(UPSTREAM, "server/cli.mjs")).href)})`;

/**
 * A free port, from below the range that the system hands out for outgoing connections (from 32768
 * on Linux, 49152 elsewhere): one of those could take it again before the engine does.
 */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = NodeCrypto.randomInt(20_000, 32_000);
    const free = await new Promise<boolean>((resolve) => {
      const server = NodeNet.createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

export interface SandboxOptions {
  /** Writes the fixture homes under `dir` and returns the engine settings that point at them. */
  readonly home?: (
    dir: string,
  ) => Record<string, string | undefined> | Promise<Record<string, string | undefined>>;
  /** Extra engine settings, applied last. */
  readonly env?: Record<string, string>;
  /** A fixed port, to restart an engine where a client expects it. */
  readonly port?: number;
}

export interface SandboxEngine {
  readonly url: string;
  readonly port: number;
  /** The throwaway folder: fixture homes, `data/` and `sockets/`. */
  readonly dir: string;
  readonly dataDir: string;
  readonly env: Readonly<Record<string, string>>;
  /** Everything the engine printed. */
  readonly output: () => string;
  /** A request as the engine's own page makes it: loopback, with the engine's Origin. */
  readonly request: (path: string, init?: RequestInit) => Promise<Response>;
  readonly json: <T = unknown>(path: string) => Promise<T>;
  /** The answer at `path` once `ready` accepts it: a scan runs behind the request that asks for it. */
  readonly until: <T>(path: string, ready: (body: T) => boolean) => Promise<T>;
  readonly stop: () => Promise<void>;
  readonly start: () => Promise<void>;
  readonly dispose: () => Promise<void>;
}

/** Why `env` would let a sandboxed engine out, or null. */
export function sandboxProblem(env: Readonly<Record<string, string>>, dir: string): string | null {
  if (Number(env.AGENTVILLE_PORT) === LIVE_PORT) return `port ${LIVE_PORT} is the live engine's`;
  if (env.AGENTVILLE_TEST !== "1") return "AGENTVILLE_TEST must stay 1";
  if (env.AGENTVILLE_CREDENTIALS !== "file") return "the keychain must stay off";
  for (const [key, value] of Object.entries(env)) {
    if (!/(HOME|DIR|ROOT|USERPROFILE|APPDATA)$/.test(key)) continue;
    const relative = NodePath.relative(dir, value);
    if (relative.startsWith("..") || NodePath.isAbsolute(relative)) {
      return `${key} is outside the sandbox: ${value}`;
    }
  }
  return null;
}

async function defaultHome(dir: string) {
  const { makeHome } = await upstreamModule<{
    makeHome: (dir: string) => Record<string, string>;
  }>("test/fixtures/make-home.mjs");
  return makeHome(dir);
}

export async function startSandboxEngine(options: SandboxOptions = {}): Promise<SandboxEngine> {
  // Short: agents' message sockets live under it, and a unix socket path has about 104 bytes.
  const base = process.platform === "win32" ? NodeOS.tmpdir() : "/tmp";
  const dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(base, "avs-")));
  const dataDir = NodePath.join(dir, "data");
  try {
    const fixture = await (options.home ?? defaultHome)(dir);
    const port = options.port ?? (await freePort());
    const url = `http://127.0.0.1:${port}`;

    // A folder with node alone: the real one may also hold a real `claude`.
    const bin = NodePath.join(dir, "bin");
    NodeFS.mkdirSync(bin, { recursive: true });
    if (process.platform !== "win32") {
      NodeFS.symlinkSync(process.execPath, NodePath.join(bin, "node"));
    }
    const isolated = isolatedEnv({ LANG: "en_US.UTF-8", TERM: "xterm-256color" }, dataDir);
    const given = Object.fromEntries(
      Object.entries({ ...fixture, ...options.env }).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    const env: Record<string, string> = {
      ...isolated,
      AGENTVILLE_FLEET_SOCKET_ROOT: NodePath.join(dir, "sockets"),
      AGENTVILLE_ENGINE_OWNER: "agentville-code",
      AGENTVILLE_HEADLESS: "1",
      ...given,
      // Whatever the fixture says, these keep the engine in the box.
      PATH: [...(given.AGENTVILLE_FAKE_BIN ? [given.AGENTVILLE_FAKE_BIN] : []), bin]
        .concat(isolated.PATH!)
        .join(NodePath.delimiter),
      AGENTVILLE_PORT: String(port),
      AGENTVILLE_DATA_DIR: dataDir,
      AGENTVILLE_UPDATE_CHECK: "0",
      TMPDIR: NodePath.join(dir, "tmp"),
    };
    env.CLAUDE_CONFIG_DIR = env.AGENTVILLE_CLAUDE_HOME!;
    env.CODEX_HOME = env.AGENTVILLE_CODEX_HOME!;
    // `AGENTVILLE_FAKE_BIN` points at the vendored fakes, which is the one folder outside `dir`.
    const problem = sandboxProblem(env, dir);
    if (problem) throw new Error(`Refusing to start a test engine: ${problem}.`);
    for (const key of ["HOME", "TMPDIR", "AGENTVILLE_FLEET_SOCKET_ROOT", "AGENTVILLE_CLAUDE_HOME"])
      NodeFS.mkdirSync(env[key]!, { recursive: true, mode: 0o700 });
    blockSkillInstall(env.AGENTVILLE_CLAUDE_HOME!, NodePath.join(UPSTREAM, "skills"));

    let child: NodeChildProcess.ChildProcess | null = null;
    let output = "";
    const start = () =>
      new Promise<void>((resolve, reject) => {
        const engine = NodeChildProcess.spawn(
          process.execPath,
          ["--input-type=module", "-e", WATCHDOG],
          { cwd: UPSTREAM, env, stdio: ["pipe", "pipe", "pipe"] },
        );
        child = engine;
        let seen = "";
        const fail = (what: string) => {
          clearTimeout(limit);
          engine.kill("SIGKILL");
          reject(new Error(`The test engine ${what}: ${seen || "it printed nothing."}`));
        };
        const limit = setTimeout(() => fail("did not start in 45 s"), 45_000);
        const read = (chunk: Buffer) => {
          output += String(chunk);
          seen += String(chunk);
          if (seen.includes("Agentville running at")) {
            clearTimeout(limit);
            resolve();
          }
          // The engine survives any error by design; one before it listens means it never will.
          else if (seen.includes("Agentville kept running after")) fail("could not start");
          // It would try again until the test's own limit, which names no reason.
          else if (seen.includes("Agentville is waiting:")) fail("could not start");
        };
        engine.stdout.on("data", read);
        engine.stderr.on("data", read);
        engine.once("exit", () => fail("exited"));
        engine.once("error", (error) => fail(`could not run (${error.message})`));
      });
    const stop = () =>
      new Promise<void>((resolve) => {
        const engine = child;
        child = null;
        if (!engine || engine.exitCode !== null || engine.signalCode !== null) return resolve();
        engine.once("exit", () => resolve());
        engine.kill("SIGTERM");
      });
    const request = (path: string, init: RequestInit = {}) =>
      fetch(`${url}/api${path}`, {
        ...init,
        headers: { origin: url, ...(init.headers as Record<string, string> | undefined) },
      });
    const json = async <T>(path: string) => (await request(path)).json() as Promise<T>;
    const until = async <T>(path: string, ready: (body: T) => boolean) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const body = await json<T>(path);
        if (ready(body)) return body;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      throw new Error(`The test engine never gave the expected answer at ${path}.`);
    };
    await start();
    return {
      url,
      port,
      dir,
      dataDir,
      env,
      output: () => output,
      request,
      json,
      until,
      stop,
      start,
      dispose: async () => {
        await stop();
        NodeFS.rmSync(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Engine settings that let it start, stop and fork agents, with a stand-in `claude` that records
 * its arguments (`startedArgs`) and writes the job files the real one would.
 */
export const FAKE_STARTS = {
  AGENTVILLE_CLAUDE_BIN: NodePath.join(UPSTREAM, "test/fixtures/bin/claude-bg"),
};
export const startedArgs = (engine: Pick<SandboxEngine, "env">): ReadonlyArray<string[]> => {
  const log = engine.env.AGENTVILLE_FAKE_CLAUDE_LOG!;
  if (!NodeFS.existsSync(log)) return [];
  return NodeFS.readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { argv: string[] }).argv);
};

export interface PeerFrame {
  readonly msg_id: string;
  readonly message: { readonly content: string };
}

/**
 * Stands in for running agents' message sockets: records each frame, and writes the receipt a
 * real session leaves in its transcript when `ack` is on.
 */
export async function fakePeers(
  engine: Pick<SandboxEngine, "env">,
  peers: ReadonlyArray<{ readonly sessionId: string; readonly ack?: boolean }>,
) {
  const claude = engine.env.AGENTVILLE_CLAUDE_HOME!;
  const projects = NodePath.join(claude, "projects");
  const frames = new Map<string, PeerFrame[]>();
  const servers: NodeNet.Server[] = [];
  for (const { sessionId, ack = true } of peers) {
    const short = sessionId.slice(0, 8);
    const socket = NodePath.join(engine.env.AGENTVILLE_FLEET_SOCKET_ROOT!, `${short}.sock`);
    const transcript = NodeFS.readdirSync(projects)
      .map((folder) => NodePath.join(projects, folder, `${sessionId}.jsonl`))
      .find((file) => NodeFS.existsSync(file));
    const seen: PeerFrame[] = [];
    frames.set(sessionId, seen);
    const server = NodeNet.createServer((client) => {
      let text = "";
      client.on("data", (chunk) => (text += String(chunk)));
      client.on("end", () => {
        for (const line of text.split("\n").filter(Boolean)) {
          const frame = JSON.parse(line) as PeerFrame;
          seen.push(frame);
          if (!ack || !transcript) continue;
          const receipt = {
            type: "user",
            timestamp: new Date().toISOString(),
            origin: { kind: "peer", msg_id: frame.msg_id },
          };
          NodeFS.appendFileSync(transcript, `${JSON.stringify(receipt)}\n`);
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    servers.push(server);
    // The registry entry's pid must be alive everywhere; pid 1 is on macOS and Linux.
    NodeFS.writeFileSync(
      NodePath.join(claude, "sessions", `${short}.json`),
      JSON.stringify({
        pid: process.platform === "win32" ? process.pid : 1,
        sessionId,
        kind: "bg",
        status: "idle",
        messagingSocketPath: socket,
        peerProtocol: 1,
      }),
    );
  }
  return {
    frames: (sessionId: string): ReadonlyArray<PeerFrame> => frames.get(sessionId) ?? [],
    close: (sessionId?: string) =>
      Promise.all(
        servers
          .filter((_, index) => !sessionId || peers[index]!.sessionId === sessionId)
          .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
      ),
  };
}
