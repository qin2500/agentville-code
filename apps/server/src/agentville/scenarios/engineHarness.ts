// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- drives a real engine child process against fakes; no Effect runtime is involved here.
/**
 * A scenario world for the accounts engine: the real vendored engine as a child process, with its API,
 * Claude home, programs, network and clock faked. Tests reach it through scenarioProxy.ts.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const UPSTREAM_DIR = NodePath.resolve(
  import.meta.dirname,
  "../../../../../packages/agentville-engine/upstream",
);
/** The engine refuses account actions on Windows by design, and unix sockets carry its messages. */
export const isWindows = NodeOS.type() === "Windows_NT";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Every fake secret starts with this, so a test can look for leaks. */
export const SECRET_MARK = "tok-SECRET-";
export const POOL_TOKEN = `${SECRET_MARK}pool`;
const LOGIN_TEXT = "Failed to authenticate: this login reached its time limit";
export const LIMIT_TEXT = "You've hit your weekly limit · resets Dec 25 at 9am";

export interface FakeAccount {
  readonly email: string;
  /** Percent used. Edit these while the engine runs. */
  five: number;
  week: number;
  /** When each window resets, in engine time. */
  fiveResetsAt: number;
  weekResetsAt: number;
  /** Two keys with one `uuid` and different `org` are one login's seats in two organizations. */
  readonly uuid: string;
  readonly org: { readonly uuid: string; readonly name: string; readonly type: string };
  extraUsage?: { readonly is_enabled: boolean; readonly used_credits?: number };
  /** Answer this account's usage calls with this status instead. */
  status?: number;
  /** Refuse to say whose login it is, so a switch to it cannot be confirmed. */
  refuseLogin?: boolean;
}

export type AccountSeed = Partial<Omit<FakeAccount, "email">>;

export interface World {
  network: { gateway: string; mac: string };
  vpn: { tunnel: "up" | "down"; trusted: boolean; tailscale: boolean; stuck: boolean };
  dns: { failing: Array<string>; offline: boolean; sudoAllowed: boolean; flushFixes: boolean };
  keychain: Record<string, { account: string; text: string }>;
}

export interface SavedAccount {
  readonly id: string;
  readonly label: string;
}

type Json = Record<string, any>;
export type Call = (method: string, path: string, body?: unknown) => Promise<Json>;

export interface Scenario {
  readonly root: string;
  readonly dataDir: string;
  readonly claudeHome: string;
  readonly engineUrl: string;
  readonly accounts: Record<string, FakeAccount>;
  /** Engine time. */
  readonly now: () => number;
  /** Moves engine time on, running every timer that falls due on the way. */
  readonly advance: (ms: number) => Promise<void>;
  /** Moves engine time in steps until `check` answers something truthy, and returns it. */
  readonly until: <T>(
    what: string,
    check: () => T | Promise<T>,
    options?: { readonly step?: number; readonly within?: number },
  ) => Promise<NonNullable<Exclude<T, false>>>;
  /** Waits for `promise` while engine time moves, for calls that wait on engine timers. */
  readonly during: <T>(promise: Promise<T>, step?: number) => Promise<T>;
  /** The transport used by `save`: the proxy fixture sets it. */
  call: Call;
  /** Signs in as each account in turn and saves it; the first stays signed in. */
  readonly saveAccounts: (...keys: ReadonlyArray<string>) => Promise<Record<string, SavedAccount>>;
  /** Puts `key`'s login in Claude's store, as `claude auth login` would. */
  readonly signIn: (key: string, options?: { readonly expiresIn?: number }) => void;
  /** Which fake account Claude's stored login belongs to now. */
  readonly signedInAs: () => string | null;
  readonly settings: () => Json;
  readonly world: () => World;
  readonly setWorld: (edit: (world: World) => void) => void;
  readonly job: (id: string) => FakeJob;
  /** Argument lists the engine ran `claude` with. */
  readonly claudeRuns: (verb?: string) => ReadonlyArray<ReadonlyArray<string>>;
  readonly systemRuns: (program?: string) => ReadonlyArray<ReadonlyArray<string>>;
  /** Programs and hosts the engine asked for that a scenario does not allow. */
  readonly blocked: () => string;
  readonly auditLog: (action?: string) => ReadonlyArray<Json>;
  readonly dataFile: (name: string) => Json;
  readonly output: () => string;
  /** Ends the engine as the app does when it quits (SIGTERM), and waits for it. */
  readonly quit: () => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface FakeJob {
  readonly id: string;
  readonly sessionId: string;
  readonly transcript: string;
  /** Messages the engine delivered to this agent, oldest first, unwrapped. */
  readonly messages: Array<{ readonly at: number; readonly text: string }>;
  readonly state: () => Json;
  /** Adds lines to its transcript, stamped with engine time. */
  readonly write: (...lines: ReadonlyArray<Json>) => void;
  readonly idle: () => void;
  readonly working: () => void;
  /** Stops it on Claude's usage limit, as the CLI records it. */
  readonly hitLimit: (text?: string) => void;
  /** Stops it because Claude refused the login, as the CLI records it. */
  readonly loginRefused: () => void;
}

const uuidFor = (n: number) =>
  `${n.toString(16).repeat(8)}-1111-4111-8111-${n.toString(16).repeat(12)}`;
const readLines = (file: string): Array<string> =>
  NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as NodeNet.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

/** Anthropic's profile, usage and token calls, with windows that reset in engine time. */
async function startFakeApi(accounts: Record<string, FakeAccount>, now: () => number) {
  const access = new Map<string, string>();
  const refresh = new Map<string, string>();
  let minted = 0;
  const mint = (key: string) => {
    minted++;
    const tokens = {
      access: `${SECRET_MARK}at-${key}-${minted}`,
      refresh: `${SECRET_MARK}rt-${key}-${minted}`,
    };
    access.set(tokens.access, key);
    refresh.set(tokens.refresh, key);
    return tokens;
  };
  const server = NodeHttp.createServer(async (req, res) => {
    const chunks: Array<Buffer> = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const answer = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const route = req.url!.split("?")[0];
    if (route === "/v1/oauth/token") {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Json;
      const owner = refresh.get(body.refresh_token);
      if (!owner) return answer(400, { error: "invalid_grant" });
      refresh.delete(body.refresh_token); // a refresh token works once
      const next = mint(owner);
      return answer(200, {
        access_token: next.access,
        refresh_token: next.refresh,
        expires_in: 8 * 3600,
        token_type: "Bearer",
      });
    }
    const key = access.get(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
    if (!key) return answer(401, { error: { type: "authentication_error" } });
    const account = accounts[key]!;
    if (route === "/api/oauth/profile" && account.refuseLogin)
      return answer(401, { error: { type: "authentication_error" } });
    if (route === "/api/oauth/profile")
      return answer(200, {
        account: { uuid: account.uuid, email: account.email, full_name: "Test" },
        organization: {
          uuid: account.org.uuid,
          name: account.org.name,
          organization_type: account.org.type,
        },
      });
    if (route !== "/api/oauth/usage") return answer(404, { error: "not found" });
    if (account.status) return answer(account.status, { error: "nope" });
    // A window whose reset has passed starts again from nothing.
    const window = (used: number, resetsAt: number, length: number) => {
      const passed = resetsAt <= now();
      return {
        utilization: passed ? 0 : used,
        resets_at: new Date(passed ? now() + length : resetsAt).toISOString(),
      };
    };
    return answer(200, {
      five_hour: window(account.five, account.fiveResetsAt, 5 * HOUR),
      seven_day: window(account.week, account.weekResetsAt, 7 * DAY),
      seven_day_opus: null,
      ...(account.extraUsage && { extra_usage: account.extraUsage }),
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as NodeNet.AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    ownerOf: (accessToken: string) => access.get(accessToken) ?? null,
    credential: (key: string, expiresAt: number) => {
      const tokens = mint(key);
      const company = !["claude_max", "claude_pro"].includes(accounts[key]!.org.type);
      return JSON.stringify({
        claudeAiOauth: {
          accessToken: tokens.access,
          refreshToken: tokens.refresh,
          expiresAt,
          scopes: ["user:inference", "user:profile"],
          subscriptionType: company ? "team" : "max",
          rateLimitTier: "default",
        },
      });
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** The fake `claude`: logs its arguments, answers `auth status`, and brings a job back on `respawn`. */
const FAKE_CLAUDE = (log: string) => `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
if (args[0] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "someone@example.com" }));
} else if (args[0] === "respawn") {
  const home = process.env.AGENTVILLE_CLAUDE_HOME;
  const now = Date.now() + Number(process.env.AGENTVILLE_SCENARIO_OFFSET || 0);
  const file = home + "/jobs/" + args[1] + "/state.json";
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const { detail, ...rest } = state;
  fs.writeFileSync(file, JSON.stringify({ ...rest, state: "idle", tempo: "idle", updatedAt: new Date(now).toISOString() }));
  const entry = home + "/sessions/" + args[1] + ".json";
  const session = JSON.parse(fs.readFileSync(entry, "utf8"));
  fs.writeFileSync(entry, JSON.stringify({ ...session, sessionId: state.resumeSessionId || state.sessionId, status: "idle", startedAt: now, statusUpdatedAt: now }));
}
`;

export interface ScenarioOptions {
  readonly accounts?: Record<string, AccountSeed>;
  /** Job ids (8 hex digits). Each is a live background job, idle to begin with. */
  readonly jobs?: ReadonlyArray<string>;
  /** Start on the shared pool instead of a personal login. */
  readonly onPool?: boolean;
  /** Keep Claude's login in the (fake) macOS Keychain instead of a file. */
  readonly keychain?: boolean;
  readonly vpnInstalled?: boolean;
  /** Extra fake programs by name (their source); the engine finds `recompact` by its setting. */
  readonly programs?: { readonly recompact?: string };
  /** Files to put in the data folder before the engine starts. */
  readonly data?: Record<string, unknown>;
}

export async function startScenario(options: ScenarioOptions = {}): Promise<Scenario> {
  // /tmp, not os.tmpdir(): a unix socket path has about 100 characters.
  const root = NodeFS.realpathSync(NodeFS.mkdtempSync("/tmp/av-scn-"));
  const at = (...parts: ReadonlyArray<string>) => NodePath.join(root, ...parts);
  const claudeHome = at("claude");
  const dataDir = at("data");
  const sockets = at("s");
  for (const dir of [claudeHome, dataDir, sockets, at("home"), at("bin"), at("Applications")])
    NodeFS.mkdirSync(dir, { recursive: true });
  // Claude Code names a project's folder after its path.
  const project = NodePath.join("projects", at("home").replaceAll(/[^a-zA-Z0-9]/g, "-"));
  for (const dir of ["sessions", "jobs", project])
    NodeFS.mkdirSync(NodePath.join(claudeHome, dir), { recursive: true });
  if (options.vpnInstalled) NodeFS.mkdirSync(at("Applications/NordVPN.app"));

  let offset = 0;
  const now = () => Date.now() + offset;
  const stamp = () => new Date(now()).toISOString();

  const accounts: Record<string, FakeAccount> = {};
  Object.entries(options.accounts ?? { A: {} }).forEach(([key, seed], index) => {
    accounts[key] = {
      email: `${key.toLowerCase()}@example.com`,
      five: 10,
      week: 10,
      fiveResetsAt: now() + 3 * HOUR,
      weekResetsAt: now() + 5 * DAY,
      uuid: uuidFor(index + 1),
      org: { uuid: uuidFor(index + 10), name: `Org ${key}`, type: "claude_max" },
      ...seed,
    };
  });
  const api = await startFakeApi(accounts, now);

  const world: World = {
    network: { gateway: "192.0.2.1", mac: "0a:1b:2c:3d:4e:5f" },
    vpn: { tunnel: "up", trusted: false, tailscale: true, stuck: false },
    dns: { failing: [], offline: false, sudoAllowed: false, flushFixes: true },
    keychain: {},
  };
  const readWorld = () => JSON.parse(NodeFS.readFileSync(at("world.json"), "utf8")) as World;
  const writeWorld = (next: World) => {
    NodeFS.writeFileSync(at("world.json.tmp"), JSON.stringify(next));
    NodeFS.renameSync(at("world.json.tmp"), at("world.json"));
  };
  writeWorld(world);

  const settingsFile = NodePath.join(claudeHome, "settings.json");
  NodeFS.writeFileSync(
    settingsFile,
    `${JSON.stringify(
      {
        permissions: { allow: ["Bash(ls:*)"] },
        model: "opus",
        env: {
          KEEP_ME: "yes",
          ...(options.onPool && {
            ANTHROPIC_BASE_URL: "https://gateway.example",
            ANTHROPIC_AUTH_TOKEN: POOL_TOKEN,
            ANTHROPIC_DEFAULT_OPUS_MODEL: "cc/claude-opus-5-5",
            CLAUDE_CODE_SUBAGENT_MODEL: "cc/claude-sonnet-5-5",
          }),
        },
      },
      null,
      2,
    )}\n`,
  );

  const claudeLog = at("claude.log");
  NodeFS.writeFileSync(at("bin/claude"), FAKE_CLAUDE(claudeLog), { mode: 0o755 });

  for (const [name, source] of Object.entries(options.programs ?? {}))
    NodeFS.writeFileSync(at("bin", name), source, { mode: 0o755 });

  const servers: Array<NodeNet.Server> = [];
  const jobs = new Map<string, FakeJob>();
  for (const id of options.jobs ?? ["aaaa0001"]) {
    const sessionId = `${id}-0000-4000-8000-000000000000`;
    const transcript = NodePath.join(claudeHome, project, `${sessionId}.jsonl`);
    const stateFile = NodePath.join(claudeHome, "jobs", id, "state.json");
    const messages: Array<{ at: number; text: string }> = [];
    const write = (...lines: ReadonlyArray<Json>) => {
      NodeFS.appendFileSync(
        transcript,
        lines
          .map((line) => `${JSON.stringify({ timestamp: stamp(), sessionId, ...line })}\n`)
          .join(""),
      );
      NodeFS.utimesSync(transcript, now() / 1000, now() / 1000);
    };
    const state = () => JSON.parse(NodeFS.readFileSync(stateFile, "utf8")) as Json;
    const session = NodePath.join(claudeHome, "sessions", `${id}.json`);
    const record = (next: Json, status: string) => {
      const { detail: _old, ...rest } = state();
      NodeFS.writeFileSync(stateFile, JSON.stringify({ ...rest, ...next, updatedAt: stamp() }));
      const entry = JSON.parse(NodeFS.readFileSync(session, "utf8")) as Json;
      NodeFS.writeFileSync(session, JSON.stringify({ ...entry, status, statusUpdatedAt: now() }));
    };
    const job: FakeJob = {
      id,
      sessionId,
      transcript,
      messages,
      state,
      write,
      idle: () => record({ state: "idle", tempo: "idle" }, "idle"),
      working: () => record({ state: "working", tempo: "active" }, "busy"),
      hitLimit: (text = LIMIT_TEXT) => {
        write({
          type: "assistant",
          isApiErrorMessage: true,
          error: "rate_limit",
          message: { model: "<synthetic>", content: [{ type: "text", text }] },
        });
        record({ state: "blocked", tempo: "blocked", detail: text }, "idle");
      },
      loginRefused: () => {
        write({
          type: "assistant",
          isApiErrorMessage: true,
          error: "authentication_failed",
          message: { model: "<synthetic>", content: [{ type: "text", text: LOGIN_TEXT }] },
        });
        record({ state: "blocked", tempo: "blocked", detail: LOGIN_TEXT }, "idle");
      },
    };
    jobs.set(id, job);
    NodeFS.mkdirSync(NodePath.dirname(stateFile), { recursive: true });
    NodeFS.writeFileSync(
      stateFile,
      JSON.stringify({
        sessionId,
        name: `Agent ${id.slice(-1)}`,
        cwd: at("home"),
        state: "idle",
        tempo: "idle",
        createdAt: stamp(),
        updatedAt: stamp(),
        respawnFlags: options.onPool
          ? ["--name", `Agent ${id.slice(-1)}`, "--model", "cc/claude-opus-5-5"]
          : ["--name", `Agent ${id.slice(-1)}`],
        providerEnv: options.onPool ? { CLAUDE_CODE_SUBAGENT_MODEL: "cc/claude-sonnet-5-5" } : {},
      }),
    );
    const socket = NodePath.join(sockets, `${id}.sock`);
    NodeFS.writeFileSync(
      session,
      JSON.stringify({
        pid: process.pid, // alive for as long as the test is
        sessionId,
        jobId: id,
        kind: "bg",
        cwd: at("home"),
        status: "idle",
        startedAt: now(),
        messagingSocketPath: socket,
        peerProtocol: 1,
      }),
    );
    write({ type: "user", cwd: at("home"), message: { role: "user", content: "hi" } });
    const server = NodeNet.createServer((connection) => {
      let text = "";
      connection.on("data", (chunk) => (text += chunk.toString("utf8")));
      connection.on("error", () => {});
      connection.on("end", () => {
        for (const line of text.split("\n").filter(Boolean)) {
          const frame = JSON.parse(line) as Json;
          const content = String(frame.message.content);
          messages.push({
            at: now(),
            text: content.replace(
              /^<cross-session-message[^>]*>\n|\n<\/cross-session-message>$/g,
              "",
            ),
          });
          // The receipt: the CLI writes the message to its transcript.
          write({ type: "user", msg_id: frame.msg_id, message: { role: "user", content } });
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    servers.push(server);
  }

  for (const [name, value] of Object.entries(options.data ?? {}))
    NodeFS.writeFileSync(NodePath.join(dataDir, name), JSON.stringify(value));

  const port = await freePort();
  if (port === 5275) throw new Error("Refusing the engine's real port");
  const engineUrl = `http://127.0.0.1:${port}`;
  let output = "";
  const engine = NodeChildProcess.spawn(
    process.execPath,
    [
      "--max-old-space-size=512",
      "--import",
      NodePath.join(import.meta.dirname, "engine-preload.mjs"),
      NodePath.join(UPSTREAM_DIR, "server/cli.mjs"),
    ],
    {
      env: {
        PATH: "/usr/bin:/bin",
        HOME: at("home"),
        TMPDIR: root,
        AGENTVILLE_TEST: "1",
        AGENTVILLE_SCENARIO_ROOT: root,
        AGENTVILLE_SCENARIO_KEYCHAIN: options.keychain ? "1" : "0",
        AGENTVILLE_PORT: String(port),
        AGENTVILLE_DATA_DIR: dataDir,
        AGENTVILLE_HEADLESS: "1",
        AGENTVILLE_UPDATE_CHECK: "0",
        AGENTVILLE_OPEN_DISABLED: "1",
        AGENTVILLE_SAMPLE_MS: "60000", // the same minute as in production
        AGENTVILLE_CLAUDE_HOME: claudeHome,
        AGENTVILLE_CLAUDE_BIN: at("bin/claude"),
        AGENTVILLE_CODEX_HOME: at("no-codex"),
        AGENTVILLE_FLEET_SOCKET_ROOT: sockets,
        AGENTVILLE_ANTHROPIC_API: api.url,
        AGENTVILLE_OAUTH_TOKEN_URL: `${api.url}/v1/oauth/token`,
        ...(options.programs?.recompact && { AGENTVILLE_RECOMPACT_BIN: at("bin/recompact") }),
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  );
  const exited = new Promise<void>((resolve) => engine.once("exit", () => resolve()));
  const running = () => engine.exitCode === null && engine.signalCode === null;
  for (const stream of [engine.stdout!, engine.stderr!])
    stream.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));

  const waiting = new Map<number, () => void>();
  let sent = 0;
  engine.on("message", (message: Json) => {
    if (typeof message.offset === "number") offset = message.offset;
    if (message.type !== "advanced") return;
    waiting.get(message.id)?.();
    waiting.delete(message.id);
  });
  const advance = async (ms: number) => {
    if (!running()) throw new Error(`The engine has ended:\n${output}`);
    const id = ++sent;
    await Promise.race([
      new Promise<void>((resolve) => {
        waiting.set(id, resolve);
        engine.send({ type: "advance", id, ms });
      }),
      exited,
    ]);
  };
  const quit = async () => {
    if (running()) engine.kill("SIGTERM"); // this scenario's own child, never by name
    await exited;
  };
  const close = async () => {
    await quit();
    for (const server of servers) server.close();
    await api.close();
    NodeFS.rmSync(root, { recursive: true, force: true });
  };

  const credentialFile = NodePath.join(claudeHome, ".credentials.json");
  const KEYCHAIN_ITEM = "Claude Code-credentials";
  const storedLogin = (): string | null =>
    options.keychain
      ? (readWorld().keychain[KEYCHAIN_ITEM]?.text ?? null)
      : NodeFS.existsSync(credentialFile)
        ? NodeFS.readFileSync(credentialFile, "utf8")
        : null;
  const storeLogin = (text: string) => {
    if (!options.keychain) return NodeFS.writeFileSync(credentialFile, text, { mode: 0o600 });
    const next = readWorld();
    next.keychain[KEYCHAIN_ITEM] = { account: "someone", text };
    return writeWorld(next);
  };
  const globalConfig = NodePath.join(claudeHome, ".claude.json");
  const signIn = (key: string, { expiresIn = 8 * HOUR }: { readonly expiresIn?: number } = {}) => {
    const account = accounts[key]!;
    storeLogin(api.credential(key, now() + expiresIn));
    NodeFS.writeFileSync(
      globalConfig,
      JSON.stringify({
        oauthAccount: {
          accountUuid: account.uuid,
          emailAddress: account.email,
          organizationUuid: account.org.uuid,
          organizationName: account.org.name,
          organizationType: account.org.type,
        },
      }),
    );
  };

  const scenario: Scenario = {
    root,
    dataDir,
    claudeHome,
    engineUrl,
    accounts,
    now,
    advance,
    until: async (what, check, { step = 15_000, within = 30 * MINUTE } = {}) => {
      const deadline = now() + within;
      for (;;) {
        const found = await check();
        if (found) return found as NonNullable<Exclude<typeof found, false>>;
        if (now() >= deadline)
          throw new Error(`Gave up after ${Math.round(within / MINUTE)} min: ${what}\n${output}`);
        await advance(step);
      }
    },
    during: async (promise, step = 1000) => {
      let done = false;
      const settled = promise.finally(() => (done = true));
      settled.catch(() => {});
      while (!done) {
        await pause(20); // real time for the call itself to arrive or to answer
        if (!done) await advance(step);
      }
      return settled;
    },
    call: () => Promise.reject(new Error("Set `call` first (scenarioProxy.ts)")),
    saveAccounts: async (...keys) => {
      const saved: Record<string, SavedAccount> = {};
      for (const key of [...keys.slice(1), keys[0]!]) {
        signIn(key);
        const { account } = await scenario.call("POST", "/accounts/capture", { label: key });
        saved[key] = { id: account.id, label: account.label };
      }
      return saved;
    },
    signIn,
    signedInAs: () => {
      const text = storedLogin();
      return text && api.ownerOf(JSON.parse(text).claudeAiOauth.accessToken);
    },
    settings: () => JSON.parse(NodeFS.readFileSync(settingsFile, "utf8")) as Json,
    world: readWorld,
    setWorld: (edit) => {
      const next = readWorld();
      edit(next);
      writeWorld(next);
    },
    job: (id) => jobs.get(id)!,
    claudeRuns: (verb) =>
      readLines(claudeLog)
        .map((line) => JSON.parse(line) as Array<string>)
        .filter((args) => verb === undefined || args[0] === verb),
    systemRuns: (program) =>
      readLines(at("system.log"))
        .map((line) => JSON.parse(line) as Array<string>)
        .filter((args) => program === undefined || args[0] === program),
    blocked: () => readLines(at("blocked.log")).join("\n"),
    auditLog: (action) =>
      readLines(NodePath.join(dataDir, "account-log.jsonl"))
        .map((line) => JSON.parse(line) as Json)
        .filter((entry) => action === undefined || entry.action === action),
    dataFile: (name) =>
      JSON.parse(NodeFS.readFileSync(NodePath.join(dataDir, name), "utf8")) as Json,
    output: () => output,
    quit,
    close,
  };

  try {
    for (const deadline = Date.now() + 60_000; !output.includes("Agentville running at ");) {
      if (!running() || Date.now() > deadline)
        throw new Error(`The engine did not start:\n${output}`);
      await pause(50);
    }
  } catch (error) {
    if (running()) engine.kill("SIGKILL"); // this scenario's own child
    await close();
    throw error;
  }
  return scenario;
}
