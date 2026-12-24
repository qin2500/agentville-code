/**
 * A throwaway Agentville engine for tests: the vendored engine (read only) in a temp data
 * dir with a temp HOME, on a free port that is never 5275, with the fixture home's fake `claude`
 * (it prints a prompt and echoes lines) as the only CLI it can run. Nothing real is ever started.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test helper beside a non-Effect client.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const LIVE_PORT = 5275;
const upstream = NodeURL.fileURLToPath(
  new URL("../../../../../../packages/agentville-engine/upstream/", import.meta.url),
);

// The engine dies with this process: it exits when its stdin closes.
const WATCHDOG = `process.stdin.on('end', () => process.exit(0)); process.stdin.on('error', () => process.exit(0)); process.stdin.resume(); await import(${JSON.stringify(NodeURL.pathToFileURL(NodePath.join(upstream, "server/cli.mjs")).href)})`;

interface MakeHome {
  readonly makeHome: (dir: string) => Record<string, string>;
  readonly IDS: Record<string, string>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("no port")),
      );
    });
  });

export interface FakeClaudeEvent {
  readonly cli: string;
  readonly event: "start" | "exit" | "winch";
  readonly argv: readonly string[];
  readonly cols?: number;
  readonly rows?: number;
}

export interface DevEngine {
  readonly url: string;
  readonly port: number;
  /** Fixture session ids (`leadBlocked` is a background job: `claude attach <short>`). */
  readonly ids: Record<string, string>;
  /** The engine's environment (its temp folders). A change applies at the next `restart`. */
  readonly env: Record<string, string>;
  /** What the fake CLI did, in order. */
  readonly events: () => FakeClaudeEvent[];
  /** What the fake terminal app (`kitty`) was asked to open: pop-outs never reach a real one. */
  readonly opened: () => Array<{ readonly argv: readonly string[]; readonly cwd: string }>;
  /** A request to the engine as its own page makes it (loopback, its own Origin). */
  readonly request: (path: string, init?: RequestInit) => Promise<Response>;
  readonly stop: () => Promise<void>;
  /** Start it again on the same port and data (a server restart). */
  readonly restart: () => Promise<void>;
  readonly dispose: () => Promise<void>;
}

export async function startDevEngine(
  /** Extra environment: more fakes for the engine to use. */
  extra: Record<string, string> = {},
): Promise<DevEngine> {
  const fixtures = (await import(
    /* @vite-ignore */ NodeURL.pathToFileURL(NodePath.join(upstream, "test/fixtures/make-home.mjs"))
      .href
  )) as MakeHome;
  const temp = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avcode-term-")),
  );
  const home = NodePath.join(temp, "home");
  NodeFS.mkdirSync(home, { recursive: true });
  const fixture = fixtures.makeHome(NodePath.join(temp, "fixture"));
  const port = await freePort();
  if (port === LIVE_PORT) throw new Error("refusing the live engine's port");
  const url = `http://127.0.0.1:${port}`;
  const fakeBin = fixture.AGENTVILLE_FAKE_BIN!;
  const env: Record<string, string> = {
    ...fixture,
    AGENTVILLE_PORT: String(port),
    AGENTVILLE_DATA_DIR: NodePath.join(temp, "data"),
    AGENTVILLE_TEST: "1",
    AGENTVILLE_UPDATE_CHECK: "0",
    AGENTVILLE_HEADLESS: "1",
    AGENTVILLE_CREDENTIALS: "file",
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: NodePath.join(home, ".config"),
    CLAUDE_CONFIG_DIR: fixture.AGENTVILLE_CLAUDE_HOME!,
    CODEX_HOME: fixture.AGENTVILLE_CODEX_HOME!,
    AGENTVILLE_FLEET_SOCKET_ROOT: NodePath.join(temp, "run"),
    // The fake CLIs first, then node (their shebang), then system folders only.
    PATH: [fakeBin, NodePath.dirname(process.execPath), "/usr/bin", "/bin"].join(
      NodePath.delimiter,
    ),
    TMPDIR: NodeOS.tmpdir(),
    LANG: "en_US.UTF-8",
    ...extra,
  };

  let child: NodeChildProcess.ChildProcess | null = null;
  const start = async () => {
    const proc = NodeChildProcess.spawn(process.execPath, ["--input-type=module", "-e", WATCHDOG], {
      cwd: upstream,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child = proc;
    let out = "";
    proc.stdout?.on("data", (chunk) => (out += String(chunk)));
    proc.stderr?.on("data", (chunk) => (out += String(chunk)));
    for (let i = 0; i < 200; i++) {
      if (out.includes("running at")) return;
      if (proc.exitCode !== null) throw new Error(`dev engine exited: ${out}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`dev engine did not start: ${out}`);
  };
  const stop = () =>
    new Promise<void>((resolve) => {
      const proc = child;
      child = null;
      if (!proc || proc.exitCode !== null) return resolve();
      proc.once("exit", () => resolve());
      proc.kill("SIGTERM"); // the engine tells its pages, hangs up its PTYs and exits
    });
  await start();

  const log = fixture.AGENTVILLE_FAKE_CLAUDE_LOG!;
  const terminalLog = fixture.AGENTVILLE_FAKE_TERMINAL_LOG!;
  return {
    url,
    port,
    ids: fixtures.IDS,
    env,
    events: () =>
      NodeFS.existsSync(log)
        ? NodeFS.readFileSync(log, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as FakeClaudeEvent)
        : [],
    opened: () =>
      NodeFS.existsSync(terminalLog)
        ? NodeFS.readFileSync(terminalLog, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as { argv: string[]; cwd: string })
        : [],
    request: (path, init = {}) =>
      fetch(`${url}/api${path}`, {
        ...init,
        headers: { origin: url, ...(init.headers as Record<string, string> | undefined) },
      }),
    stop,
    restart: start,
    dispose: async () => {
      await stop();
      NodeFS.rmSync(temp, { recursive: true, force: true });
    },
  };
}
