/**
 * The vendored engine itself behind Agentville Code's routes: discovery (A1, A2), the local-only
 * API (J3) and the audit logs (J4). `AgentvilleProxy.test.ts` covers the routes over a fake engine.
 */
// oxlint-disable effecttsgo/node-builtin-import, t3code/no-global-process-runtime -- fixture homes on disk, and file modes Windows does not have.
import { expect, it } from "@effect/vitest";
import {
  AgentsSnapshot,
  ENGINE_BRIDGE_TOKEN_FILE,
  SpendReport,
} from "@t3tools/agentville-contracts";
import { AuthOrchestrationReadScope, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { codexHome, THREADS } from "../../../../packages/agentville-engine/testing/codexHome.ts";
import {
  FAKE_STARTS,
  fakePeers,
  jsonl,
  type SandboxEngine,
  type SandboxOptions,
  startedArgs,
  startSandboxEngine,
  upstreamModule,
} from "../../../../packages/agentville-engine/testing/sandbox.ts";
import { connect, publisher } from "./AgentvilleBridge.ts";
import { ALL_SCOPES, makeProxyFixture } from "../../testkit/AgentvilleProxyFixture.ts";

interface AgentRow {
  readonly id: string;
  readonly bucket: string;
  readonly role: string;
  readonly reason: string;
  readonly kind: string;
  readonly harness: string;
  readonly name: string;
  readonly nickname?: string;
  readonly project: string;
  readonly parentId: string | null;
  readonly live: boolean;
}
interface Agents {
  readonly agents: ReadonlyArray<AgentRow>;
}

const home = await upstreamModule<{
  readonly makeHome: (dir: string) => Record<string, string>;
  readonly IDS: Record<string, string>;
  readonly EXPECTED: Record<string, { bucket: string; role: string; reason?: string }>;
  readonly ENV_SECRET: string;
}>("test/fixtures/make-home.mjs");
const { prepareHome, SECRET } = await upstreamModule<{
  readonly prepareHome: (dir: string) => Record<string, string>;
  readonly SECRET: string;
}>("e2e/helpers.mjs");
const decodeSnapshot = Schema.decodeUnknownEffect(AgentsSnapshot);
const decodeSpend = Schema.decodeUnknownEffect(SpendReport);
interface Snapshot {
  readonly gateway?: {
    readonly outbox: ReadonlyArray<{ readonly id: string; readonly paused?: boolean }>;
  } | null;
}

const claude = (name: string) => `claude-code:${home.IDS[name]}`;

/** The engine on fixture homes, and Agentville Code attached to it with a signed-in browser. */
const makeFork = Effect.fn("makeFork")(function* (options: SandboxOptions = {}) {
  const engine = yield* Effect.acquireRelease(
    Effect.promise(() => startSandboxEngine(options)),
    (running) => Effect.promise(() => running.dispose()),
  );
  const proxy = yield* makeProxyFixture(engine.url);
  const browser = yield* proxy.issueBrowser(ALL_SCOPES);
  const call = (path: string, init: { method?: string; body?: unknown } = {}) =>
    proxy.send(`/api/agentville${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        cookie: proxy.cookie(browser.token),
        origin: `http://127.0.0.1:${proxy.port}`,
        "content-type": "application/json",
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  const agents = Effect.fnUntraced(function* () {
    const response = yield* call("/agents");
    expect(response.status, response.body).toBe(200);
    return new Map((JSON.parse(response.body) as Agents).agents.map((a) => [a.id, a]));
  });
  return { engine, call, agents, proxy };
});

const transcriptOf = (engine: SandboxEngine, name: string) =>
  NodePath.join(
    engine.env.AGENTVILLE_CLAUDE_HOME!,
    "projects/-work-demo-app",
    `${home.IDS[name]}.jsonl`,
  );

/** What `claude --bg` leaves in the transcript of the session that ran it. */
const launchRecords = (jobId: string, id: string, timestamp: string) => [
  {
    type: "assistant",
    timestamp,
    message: {
      stop_reason: "tool_use",
      content: [
        { type: "tool_use", id, name: "Bash", input: { command: 'claude --bg -n "Lead" "go"' } },
      ],
    },
  },
  {
    type: "user",
    timestamp,
    message: {
      content: [{ type: "tool_result", tool_use_id: id, content: `backgrounded · ${jobId}` }],
    },
  },
];

it.live(
  "[parity:A1] finds every Claude session, job, subagent and teammate through Agentville Code",
  () =>
    Effect.gen(function* () {
      // `prepareHome` puts binary, truncated and misshapen files beside the real-looking ones.
      const { agents, call } = yield* makeFork({ home: prepareHome });
      const found = yield* agents();
      const expected = Object.entries(home.EXPECTED).filter(([id]) => id.startsWith("claude-"));
      expect([...found.keys()].filter((id) => id.startsWith("claude-")).toSorted()).toEqual(
        expected.map(([id]) => id).toSorted(),
      );
      for (const [id, want] of expected) expect(found.get(id), id).toMatchObject(want);

      expect(found.get(claude("soloTurn"))).toMatchObject({ kind: "session", live: true });
      expect(found.get(claude("leadBuilding"))).toMatchObject({ kind: "job", name: "API Lead" });
      expect(found.get(claude("leadBuilding"))!.parentId).toBe(claude("boss"));
      // A running subagent is on its own task; an idle teammate waits for its lead.
      for (const [sub, name] of [
        ["worker", "test-engineer"],
        ["mate", "reviewer"],
      ]) {
        expect(found.get(`${claude("leadBuilding")}:sub:${sub}`), sub).toMatchObject({
          name,
          parentId: claude("leadBuilding"),
        });
      }
      const body = (yield* call("/agents")).body;
      for (const secret of [SECRET, home.ENV_SECRET]) expect(body).not.toContain(secret);
    }),
);

it.live(
  "[parity:A1] reads a Claude transcript on from where it stopped, also after an engine restart",
  () =>
    Effect.gen(function* () {
      const { engine, agents } = yield* makeFork({ home: home.makeHome });
      const file = transcriptOf(engine, "boss");
      const cache = NodePath.join(engine.dataDir, "transcript-edges.json");
      const offset = () => {
        try {
          return JSON.parse(NodeFS.readFileSync(cache, "utf8")).files[file].offset as number;
        } catch {
          return 0;
        }
      };
      const parents = (yield* agents()).get(claude("leadBuilding"))!.parentId;
      expect(parents).toBe(claude("boss"));
      const size = NodeFS.statSync(file).size;
      yield* Effect.promise(() => engine.until("/agents", () => offset() === size));

      // Blank what was already read, so only a second read of it would lose the boss's leads.
      yield* Effect.promise(() => engine.stop());
      const text = NodeFS.readFileSync(file, "utf8");
      NodeFS.writeFileSync(
        file,
        text.replaceAll("--bg", "--xx").replaceAll("backgrounded", "somethingxyz"),
      );
      expect(NodeFS.statSync(file).size).toBe(size);
      // The appended launch names a session that is a job from here on.
      const jobId = home.IDS.soloError!.slice(0, 8);
      const now = yield* DateTime.now;
      const ago = (minutes: number) => DateTime.formatIso(DateTime.subtract(now, { minutes }));
      NodeFS.appendFileSync(file, jsonl(launchRecords(jobId, "late", ago(58))));
      const job = NodePath.join(engine.env.AGENTVILLE_CLAUDE_HOME!, "jobs", jobId);
      NodeFS.mkdirSync(job, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(job, "state.json"),
        JSON.stringify({
          sessionId: home.IDS.soloError,
          resumeSessionId: home.IDS.soloError,
          name: "Late Lead",
          state: "working",
          tempo: "active",
          createdAt: ago(1),
          updatedAt: ago(0),
          children: [],
        }),
      );
      yield* Effect.promise(() => engine.start());
      const after = yield* agents();
      expect(after.get(claude("leadBuilding"))!.parentId).toBe(claude("boss"));
      expect(after.get(claude("soloError"))).toMatchObject({
        name: "Late Lead",
        parentId: claude("boss"),
      });
    }),
);

it.live("[parity:A1] finds the leads in a transcript too big to read inside one scan", () =>
  Effect.gen(function* () {
    const { engine } = yield* makeFork({
      home: (dir) => {
        const env = home.makeHome(dir);
        const file = NodePath.join(
          env.AGENTVILLE_CLAUDE_HOME!,
          "projects/-work-demo-app",
          `${home.IDS.boss}.jsonl`,
        );
        const text = NodeFS.readFileSync(file, "utf8");
        const [first, ...rest] = text.split("\n");
        const filler = JSON.stringify({ type: "progress", data: "x".repeat(1024 * 1024) });
        const big = [first, ...Array.from({ length: 12 }, () => filler), ...rest];
        NodeFS.writeFileSync(file, big.join("\n"));
        return env;
      },
    });
    const listed = yield* Effect.promise(() =>
      engine.until<Agents>("/agents", ({ agents }) =>
        agents.some((a) => a.id === claude("leadBuilding") && a.parentId === claude("boss")),
      ),
    );
    expect(listed.agents.find((a) => a.id === claude("boss"))).toMatchObject({ role: "boss" });
  }),
);

it.live(
  "[parity:A2] finds Codex threads, rollouts and spawn edges, and rests imported mirrors",
  () =>
    Effect.gen(function* () {
      const { agents } = yield* makeFork({ home: codexHome });
      const found = yield* agents();
      const thread = (id: string) => found.get(`codex:${id}`);
      expect(thread(THREADS.parent)).toMatchObject({
        harness: "codex",
        bucket: "building",
        name: "Split the parser",
        project: "codex-app",
        parentId: null,
      });
      expect(thread(THREADS.child)).toMatchObject({
        kind: "thread",
        name: "Curie",
        role: "sub",
        parentId: `codex:${THREADS.parent}`,
      });
      expect(thread(THREADS.archived)).toMatchObject({ bucket: "resting" });
      expect(thread(THREADS.mirror)).toMatchObject({ bucket: "resting", live: false });
      expect(thread(THREADS.touched)).toMatchObject({ bucket: "stalled" });
      expect(thread(THREADS.failed)).toMatchObject({ bucket: "stalled" });
      // A rollout with no database row is still a thread.
      expect(thread(home.IDS.codexTurn!)).toMatchObject({ bucket: "stalled", role: "solo" });
    }),
);

it.live("[parity:A2] answers from the rollouts when the Codex database is unreadable", () =>
  Effect.gen(function* () {
    // `prepareHome` writes a state_5.sqlite that is not a database, and a garbage rollout.
    const { agents } = yield* makeFork({ home: prepareHome });
    const codex = [...(yield* agents()).values()].filter((a) => a.harness === "codex");
    const expected = Object.entries(home.EXPECTED).filter(([id]) => id.startsWith("codex:"));
    expect(codex.map((a) => a.id).toSorted()).toEqual(expected.map(([id]) => id).toSorted());
    for (const [id, want] of expected) {
      expect(
        codex.find((a) => a.id === id),
        id,
      ).toMatchObject(want);
    }
  }),
);

it.live("a Replay thread, whose provider the engine leaves out, keeps the whole snapshot", () =>
  Effect.gen(function* () {
    const { engine, call } = yield* makeFork({ env: { AGENTVILLE_ENGINE_BRIDGE: "1" } });
    const socket = yield* connect(
      {
        baseUrl: engine.url,
        status: Effect.succeed({ health: "ok", engine: { bridge: { enabled: true } } }),
      },
      NodePath.join(engine.dataDir, ENGINE_BRIDGE_TOKEN_FILE),
    );
    if (!socket) throw new Error("The bridge stayed idle");
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          socket.onopen = () => resolve();
          socket.onerror = () => reject(new Error("The engine refused the bridge"));
        }),
    );
    const thread = {
      id: ThreadId.make("replay-1"),
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make("replay-1"),
      },
      providerInstanceId: ProviderInstanceId.make("replay"),
      worktreePath: null,
      status: "running",
      pendingRuntimeRequest: null,
      settledOverride: null,
      updatedAt: yield* DateTime.now,
    } as const;
    publisher("local", (frame) => socket.send(JSON.stringify(frame)))(
      [thread],
      [
        {
          threadId: thread.id,
          provider: "replay",
          providerThreadId: "native-1",
          projectPath: "/work/demo-app",
          chosenTitle: "Replay thread",
        },
      ],
    );
    const id = "t3:local:replay-1";
    yield* Effect.promise(() =>
      engine.until<Agents>("/agents", ({ agents }) => agents.some((a) => a.id === id)),
    );
    const body: unknown = JSON.parse((yield* call("/agents")).body);
    expect((body as Agents).agents.find((a) => a.id === id)).toMatchObject({ provider: null });
    const { agents } = yield* decodeSnapshot(body);
    expect(agents.find((a) => a.id === id)).toMatchObject({
      name: "Replay thread",
      provider: null,
      bucket: "building",
    });
    // Nobody else is missing, so no other agent needed to be left out either.
    expect(agents).toHaveLength((body as Agents).agents.length);
    expect(agents.map((a) => a.id)).toEqual(expect.arrayContaining(Object.keys(home.EXPECTED)));
  }),
);

/** A raw request to the engine, with exactly these headers. */
const rawRequest = (
  engine: SandboxEngine,
  path: string,
  headers: Record<string, string>,
  method = "GET",
  body?: string,
) =>
  Effect.promise(
    () =>
      new Promise<{
        readonly status: number;
        readonly headers: NodeHttp.IncomingHttpHeaders;
        readonly body: string;
      }>((resolve, reject) => {
        const request = NodeHttp.request(
          { host: "127.0.0.1", port: engine.port, path, method, headers },
          (response) => {
            let text = "";
            response.on("data", (chunk) => (text += String(chunk)));
            response.on("end", () =>
              resolve({ status: response.statusCode!, headers: response.headers, body: text }),
            );
          },
        );
        request.once("error", reject);
        request.end(body);
      }),
  );

const connects = (host: string, port: number) =>
  Effect.promise(
    () =>
      new Promise<boolean>((resolve) => {
        const socket = NodeNet.connect({ host, port });
        const done = (open: boolean) => {
          socket.destroy();
          resolve(open);
        };
        socket.setTimeout(1_000, () => done(false));
        socket.once("connect", () => done(true));
        socket.once("error", () => done(false));
      }),
  );

it.live("[parity:J3] the engine listens on loopback and refuses other hosts and origins", () =>
  Effect.gen(function* () {
    const { engine } = yield* makeFork();
    expect(yield* connects("127.0.0.1", engine.port)).toBe(true);
    const outside = Object.values(NodeOS.networkInterfaces())
      .flat()
      .filter((entry) => entry && !entry.internal && entry.family === "IPv4");
    for (const entry of outside) {
      expect(yield* connects(entry!.address, engine.port), "a network address").toBe(false);
    }

    const host = `127.0.0.1:${engine.port}`;
    const refused: ReadonlyArray<Record<string, string>> = [
      { host: `agentville.example:${engine.port}` }, // DNS rebinding
      { host: "127.0.0.1:1" },
      { host, origin: "https://example.com" },
      { host, origin: "null" },
      { host, origin: "http://127.0.0.1:1" },
      { host, "sec-fetch-site": "cross-site" },
      { host: "agentville.example", "x-forwarded-host": host },
    ];
    for (const headers of refused) {
      const response = yield* rawRequest(engine, "/api/agents", headers);
      expect(response.status, JSON.stringify(headers)).toBe(403);
      expect(response.body).not.toContain("claude-code:");
    }
    const json = { host, "content-type": "application/json" };
    const write = (headers: Record<string, string>) =>
      rawRequest(engine, "/api/usage-pause", headers, "POST", '{"enabled":false}');
    expect((yield* write(json)).status, "a write needs an Origin").toBe(403);
    expect((yield* write({ ...json, origin: `http://${host}` })).status).toBe(200);
  }),
);

it.live("the key in an artifact's address, for the engine's own page, opens nothing here", () =>
  Effect.gen(function* () {
    const id = "11111111-2222-4333-8444-555555555555";
    const { engine, call, proxy } = yield* makeFork({
      home: (dir) => {
        const env = home.makeHome(dir);
        const file = NodePath.join(dir, "page.html");
        NodeFS.writeFileSync(file, "<h1>saved</h1>");
        const project = NodePath.join(env.AGENTVILLE_CLAUDE_HOME!, "projects/-work-artifact");
        NodeFS.mkdirSync(project, { recursive: true });
        const use = { type: "tool_use", id: "t-1", name: "Artifact", input: { file_path: file } };
        NodeFS.writeFileSync(
          NodePath.join(project, "session.jsonl"),
          jsonl([
            { type: "assistant", message: { content: [use] } },
            {
              type: "user",
              timestamp: "2030-01-01T00:00:00.000Z",
              message: { content: [{ type: "tool_result", tool_use_id: "t-1" }] },
              toolUseResult: {
                url: "https://claude.ai/artifact/a",
                path: file,
                artifact_id: id,
                title: "Saved",
              },
            },
          ]),
        );
        return env;
      },
    });
    const { artifacts } = JSON.parse((yield* call("/artifacts")).body) as {
      readonly artifacts: ReadonlyArray<{
        readonly id: string;
        readonly viewUrl: string;
        readonly frameUrl: string;
      }>;
    };
    const { viewUrl, frameUrl } = artifacts.find((artifact) => artifact.id === id)!;
    expect(viewUrl).toBe(`/artifact-view/${id}/index.html`);
    expect(frameUrl).toMatch(new RegExp(`^/artifact-view/${id}/~[0-9a-f]{64}/index\\.html$`));

    // How a page in a sandbox asks for its own files. The engine answers it because of the key.
    const opaque = {
      origin: "null",
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "cors",
    };
    const host = `127.0.0.1:${engine.port}`;
    const direct = yield* rawRequest(engine, frameUrl, { host, ...opaque });
    expect([direct.status, direct.body]).toEqual([200, "<h1>saved</h1>"]);
    expect(direct.headers["access-control-allow-origin"]).toBe("null");

    // Here the key counts for nothing: the same refusals as without it. A page in a sandbox stays
    // out even in a signed-in browser, which sends the cookie along.
    const session = yield* proxy.issue(ALL_SCOPES);
    const browser = yield* proxy.issueBrowser([AuthOrchestrationReadScope]);
    const cookie = proxy.cookie(browser.token);
    const { ticket } = yield* proxy.auth.issueWebSocketTicket(session, { use: "media" });
    const ticketed = `?wsTicket=${encodeURIComponent(Redacted.value(ticket))}`;
    const refused = [
      { path: frameUrl, status: 401 },
      { path: frameUrl, headers: opaque, status: 401 },
      { path: frameUrl, headers: { ...opaque, cookie }, status: 401 },
      { path: frameUrl + ticketed, status: 401 },
      { path: frameUrl + ticketed, headers: opaque, status: 401 },
      { path: frameUrl + ticketed, token: session.token, status: 401 },
      { path: frameUrl, method: "POST", token: session.token, status: 405 },
    ];
    for (const { path, status, ...init } of refused) {
      const response = yield* proxy.send(path, init);
      expect(response.status, JSON.stringify(Object.keys(init))).toBe(status);
      expect(response.body).not.toContain("saved");
      // At most the desktop page's own name (apiCors.ts), which an artifact page does not have.
      expect(String(response.headers["access-control-allow-origin"])).not.toMatch(/null|\*/);
    }
    // Signed in it is a page like any other: in the sandbox, and unreadable to another origin.
    expect((yield* proxy.send(frameUrl, { headers: { cookie } })).status).toBe(200);
    const signedIn = yield* proxy.send(frameUrl, { headers: opaque, token: session.token });
    expect([signedIn.status, signedIn.body]).toEqual([200, "<h1>saved</h1>"]);
    expect(signedIn.headers["access-control-allow-origin"]).toBeUndefined();
    expect(signedIn.headers["content-security-policy"]).toBe("sandbox allow-scripts");
  }),
);

it.live("the Account button's notice names each part that opening the menu clears", () =>
  Effect.gen(function* () {
    const { engine, call } = yield* makeFork({
      home: (dir) => {
        const data = NodePath.join(dir, "data");
        NodeFS.mkdirSync(data, { recursive: true });
        const told = (title: string, at: number) => ({ title, message: `${title}.`, at, count: 1 });
        NodeFS.writeFileSync(
          NodePath.join(data, "notifications.json"),
          JSON.stringify({
            "agentville:free-reset": told("Reset", 1),
            "agentville:sign-in:a-1": told("Sign-in", 2),
          }),
        );
        return home.makeHome(dir);
      },
    });
    const { accountNotice } = yield* decodeSnapshot(JSON.parse((yield* call("/agents")).body));
    const ids = accountNotice?.ids ?? [];
    expect(ids).toEqual(["agentville:sign-in:a-1", "agentville:free-reset"]);
    expect(accountNotice).toMatchObject({ message: "Sign-in. Reset.", at: 2 });
    for (const id of ids) {
      expect((yield* call("/notify/clear", { body: { id } })).status).toBe(200);
    }
    yield* Effect.promise(() =>
      engine.until<{ accountNotice: unknown }>("/agents", (body) => body.accountNotice === null),
    );
  }),
);

/** Page-only routes that are safe to call for real on fixture homes, with a request each refuses. */
const PAGE_ONLY: ReadonlyArray<{ readonly path: string; readonly body: unknown }> = [
  { path: "/accounts/free-reset", body: { id: "nobody" } },
  { path: "/accounts/free-reset-web", body: { id: "nobody" } },
  { path: "/browser/open/ack", body: { id: "nobody" } },
];

it.live("[parity:J3] page-only actions need the page's header, which Agentville Code adds", () =>
  Effect.gen(function* () {
    const { engine, call } = yield* makeFork();
    for (const { path, body } of PAGE_ONLY) {
      const direct = (headers: Record<string, string> = {}) =>
        Effect.promise(() =>
          engine.request(path, {
            method: "POST",
            headers: { "content-type": "application/json", ...headers },
            body: JSON.stringify(body),
          }),
        );
      expect((yield* direct()).status, path).toBe(403);
      expect((yield* call(path, { body })).status, path).not.toBe(403);
      // A known limit, not a protection: any program on this computer can send the header and the
      // Origin, and so imitate the page. These checks stop web pages, not local processes.
      expect((yield* direct({ "x-agentville-ui": "1" })).status, path).not.toBe(403);
    }
  }),
);

it.live("a waiting message's countdown stops while the page says the pointer is on it", () =>
  Effect.gen(function* () {
    const createdAt = DateTime.toEpochMillis(yield* DateTime.now);
    const { engine, call, proxy } = yield* makeFork({
      home: (dir) => {
        const env = home.makeHome(dir);
        const data = NodePath.join(dir, "data");
        const workdir = NodePath.join(dir, "gateway/work");
        NodeFS.mkdirSync(data, { recursive: true });
        NodeFS.mkdirSync(workdir, { recursive: true });
        const put = (file: string, value: unknown) =>
          NodeFS.writeFileSync(NodePath.join(data, file), JSON.stringify(value));
        put("gateway.json", {
          home: NodePath.join(dir, "gateway"),
          name: "Gateway",
          workdir,
          keepAlive: false,
        });
        const message = { kind: "ask", agentId: "a", agentName: "Lead", to: "robin", body: "b" };
        put(
          "gateway-outbox.json",
          ["o-1", "o-2"].map((id) => ({
            ...message,
            id,
            subject: id,
            createdAt,
            status: "pending",
          })),
        );
        return env;
      },
    });
    /** The engine keeps a snapshot for a moment, so a change shows on one of the next polls. */
    const shows = (ids: ReadonlyArray<string>) =>
      Effect.promise(() =>
        engine.until<Snapshot>("/agents", ({ gateway }) => {
          const paused = gateway?.outbox.filter((item) => item.paused).map((item) => item.id);
          return gateway?.outbox.length === 2 && paused?.join() === ids.join();
        }),
      );
    const pause = (body: unknown) => call("/gateway/outbox/pause", { body });
    // The engine reads the gateway's settings on the first request about it.
    expect((yield* call("/gateway/status")).status).toBe(200);
    yield* shows([]);
    const direct = yield* Effect.promise(() =>
      engine.request("/gateway/outbox/pause", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: ["o-2"], paused: true }),
      }),
    );
    expect(direct.status, "without the page's header").toBe(403);
    expect((yield* pause({ ids: ["o-1", "unknown"], paused: true })).status).toBe(200);
    yield* shows(["o-1"]);
    // Another program with a valid token may neither end the pause nor start one.
    const { token } = yield* proxy.issue(ALL_SCOPES);
    for (const paused of [false, true]) {
      const refused = yield* proxy.send("/api/agentville/gateway/outbox/pause", {
        method: "POST",
        token,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: ["o-1"], paused }),
      });
      expect(refused.status).toBe(403);
    }
    expect((yield* pause({ ids: ["o-1"], paused: "yes" })).status).toBe(400);
    expect((yield* pause({ ids: ["o-1"], paused: false })).status).toBe(200);
    yield* shows([]);
  }),
);

it.live("[parity:J3] a confirmation runs once, and only what it was shown for", () =>
  Effect.gen(function* () {
    const { engine, call } = yield* makeFork({ env: FAKE_STARTS });
    const peers = yield* Effect.acquireRelease(
      Effect.promise(() => fakePeers(engine, [{ sessionId: home.IDS.soloTurn! }])),
      (open) => Effect.promise(() => open.close()),
    );
    const id = claude("soloTurn");
    yield* Effect.promise(() =>
      engine.until<{ agents: ReadonlyArray<{ id: string; messageWhy?: string }> }>(
        "/agents",
        ({ agents }) => agents.some((a) => a.id === id && !a.messageWhy),
      ),
    );
    const preview = Effect.fnUntraced(function* () {
      const response = yield* call("/message/preview", { body: { id, text: "Carry on." } });
      expect(response.status, response.body).toBe(200);
      return (JSON.parse(response.body) as { confirm: string }).confirm;
    });
    const confirm = yield* preview();
    expect((yield* call("/act/run", { body: { confirm } })).status, "another action").toBe(409);
    expect(startedArgs(engine)).toEqual([]);
    expect((yield* call("/message/send", { body: { confirm: "guess" } })).status).toBe(409);
    expect((yield* call("/message/send", { body: {} })).status).toBe(409);
    expect((yield* call("/message/send", { body: { confirm } })).status).toBe(200);
    expect((yield* call("/message/send", { body: { confirm } })).status, "used").toBe(409);
    expect(peers.frames(home.IDS.soloTurn!)).toHaveLength(1);
  }),
);

it.live("[parity:J3] sends are limited to ten messages and five fleet sends a minute", () =>
  Effect.gen(function* () {
    // A dry run counts each send and opens no socket.
    const { engine, call } = yield* makeFork({ env: { AGENTVILLE_FLEET_DRY_RUN: "1" } });
    const peers = yield* Effect.acquireRelease(
      Effect.promise(() => fakePeers(engine, [{ sessionId: home.IDS.soloTurn! }])),
      (open) => Effect.promise(() => open.close()),
    );
    const id = claude("soloTurn");
    yield* Effect.promise(() =>
      engine.until<{ agents: ReadonlyArray<{ id: string; messageWhy?: string }> }>(
        "/agents",
        ({ agents }) => agents.some((a) => a.id === id && !a.messageWhy),
      ),
    );
    const statuses = Effect.fnUntraced(function* (
      count: number,
      preview: { readonly path: string; readonly body: object },
      send: string,
    ) {
      const seen: number[] = [];
      for (let index = 0; index < count; index++) {
        const shown = yield* call(preview.path, { body: preview.body });
        const { confirm } = JSON.parse(shown.body) as { confirm: string };
        seen.push((yield* call(send, { body: { ...preview.body, confirm, ids: [id] } })).status);
      }
      return seen;
    });
    const message = { path: "/message/preview", body: { id, text: "Carry on." } };
    expect(yield* statuses(11, message, "/message/send")).toEqual([
      ...Array.from({ length: 10 }, () => 200),
      429,
    ]);
    const fleet = { path: "/fleet/preview", body: { action: "offline" } };
    expect(yield* statuses(6, fleet, "/fleet/send")).toEqual([200, 200, 200, 200, 200, 429]);
    expect(peers.frames(home.IDS.soloTurn!)).toHaveLength(0);
  }),
);

const CANARY = {
  message: "CANARY-message-text-51f0",
  broadcast: "CANARY-broadcast-text-77ab",
  fleet: "CANARY-fleet-text-c03d",
  prompt: "CANARY-start-prompt-9e12",
  token: "sk-ant-api03-CANARYTOKENdoNotLog0123456789",
};

const auditLogs = (engine: SandboxEngine) =>
  Object.fromEntries(
    NodeFS.readdirSync(engine.dataDir)
      .filter((name) => name.endsWith("-log.jsonl"))
      .map((name) => {
        const file = NodePath.join(engine.dataDir, name);
        return [
          name,
          { text: NodeFS.readFileSync(file, "utf8"), mode: NodeFS.statSync(file).mode },
        ];
      }),
  );

const entries = (text: string) =>
  text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { readonly action: string } & Record<string, unknown>);

it.live("[parity:J4] the fleet log keeps ids and outcomes, never text, prompts or secrets", () =>
  Effect.gen(function* () {
    const { engine, call } = yield* makeFork({ env: FAKE_STARTS });
    const peers = yield* Effect.acquireRelease(
      Effect.promise(() =>
        fakePeers(engine, [
          { sessionId: home.IDS.soloTurn! },
          { sessionId: home.IDS.leadBlocked! },
        ]),
      ),
      (open) => Effect.promise(() => open.close()),
    );
    const [solo, lead] = [claude("soloTurn"), claude("leadBlocked")];
    yield* Effect.promise(() =>
      engine.until<{ agents: ReadonlyArray<{ id: string; messageWhy?: string }> }>(
        "/agents",
        ({ agents }) =>
          [solo, lead].every((id) => agents.some((a) => a.id === id && !a.messageWhy)),
      ),
    );
    const confirmed = Effect.fnUntraced(function* (
      preview: string,
      send: string,
      body: Record<string, unknown>,
    ) {
      const shown = yield* call(preview, { body });
      expect(shown.status, shown.body).toBe(200);
      const { confirm } = JSON.parse(shown.body) as { confirm: string };
      const sent = yield* call(send, { body: { ...body, confirm } });
      expect(sent.status, sent.body).toBe(200);
    });
    const withToken = (text: string) => `${text} ${CANARY.token}`;
    yield* confirmed("/message/preview", "/message/send", {
      id: solo,
      text: withToken(CANARY.message),
    });
    yield* confirmed("/broadcast/preview", "/broadcast/send", {
      ids: [solo, lead],
      text: withToken(CANARY.broadcast),
    });
    yield* confirmed("/fleet/preview", "/fleet/send", {
      action: "offline",
      ids: [solo],
      text: withToken(CANARY.fleet),
    });
    yield* confirmed("/act/preview", "/act/run", {
      kind: "start",
      prompt: withToken(CANARY.prompt),
      cwd: NodePath.join(engine.dir, "work/demo-app"),
    });

    // The text really went out; only the log leaves it out.
    const delivered = JSON.stringify(peers.frames(home.IDS.soloTurn!));
    for (const text of [CANARY.message, CANARY.broadcast, CANARY.fleet, CANARY.token]) {
      expect(delivered).toContain(text);
    }
    expect(startedArgs(engine).flat().join(" ")).toContain(CANARY.prompt);

    const log = auditLogs(engine)["fleet-log.jsonl"]!;
    expect(entries(log.text).map((entry) => entry.action)).toEqual([
      "message",
      "broadcast",
      "offline",
      "start",
    ]);
    expect(entries(log.text)[0]).toMatchObject({ results: [{ id: solo, status: "delivered" }] });
    for (const canary of Object.values(CANARY)) {
      expect(log.text).not.toContain(canary);
      expect(engine.output()).not.toContain(canary);
    }
    if (process.platform !== "win32") expect(log.mode & 0o777).toBe(0o600);
  }),
);

interface FakeAccount {
  readonly email: string;
  readonly five: number;
  readonly week: number;
}
const { makeAccountHome, TOKEN } = await upstreamModule<{
  readonly makeAccountHome: (dir: string) => { env: Record<string, string>; home: string };
  readonly TOKEN: string;
}>("test/fixtures/account-home.mjs");
const { fakeAnthropic, TOKEN_MARK, UUID } = await upstreamModule<{
  readonly fakeAnthropic: (accounts: Record<string, FakeAccount>) => Promise<{
    readonly env: Record<string, string>;
    readonly cred: (key: string) => string;
    readonly close: () => Promise<void>;
  }>;
  readonly TOKEN_MARK: string;
  readonly UUID: Record<string, string>;
}>("test/fixtures/fake-anthropic.mjs");

/** A fake Claude home and Anthropic API, signed in to account A. */
const makeAccountsFork = Effect.fn("makeAccountsFork")(function* (
  accounts: Record<string, FakeAccount>,
  env: Record<string, string> = {},
) {
  const api = yield* Effect.acquireRelease(
    Effect.promise(() => fakeAnthropic(accounts)),
    (open) => Effect.promise(() => open.close()),
  );
  const fork = yield* makeFork({
    home: (dir) => {
      const made = makeAccountHome(dir);
      NodeFS.writeFileSync(NodePath.join(made.home, ".credentials.json"), api.cred("A"));
      return { ...made.env, ...api.env, FAKE_REPLY: "ok" };
    },
    env,
  });
  const store = NodePath.join(fork.engine.env.AGENTVILLE_CLAUDE_HOME!, ".credentials.json");
  return { ...fork, api, store };
});

it.live.skipIf(process.platform === "win32")(
  "[parity:J4] the account log keeps ids and outcomes, never tokens or gateway settings",
  () =>
    Effect.gen(function* () {
      const { engine, call } = yield* makeAccountsFork({
        A: { email: "first@example.com", five: 12, week: 40 },
        B: { email: "second@example.com", five: 5, week: 10 },
      });
      const captured = yield* call("/accounts/capture", { body: {} });
      expect(captured.status, captured.body).toBe(200);
      const status = JSON.parse((yield* call("/account")).body) as { confirm: string };
      const switched = yield* call("/account/switch", {
        body: { to: "personal", confirm: status.confirm },
      });
      expect(switched.status, switched.body).toBe(200);
      const undone = yield* call("/account/undo", { body: {} });
      expect(undone.status, undone.body).toBe(200);

      const log = auditLogs(engine)["account-log.jsonl"]!;
      expect(entries(log.text)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ action: "switch", from: "pool", restored: false }),
          expect.objectContaining({ action: "undo" }),
        ]),
      );
      for (const secret of [TOKEN, TOKEN_MARK, "gateway.example", "ANTHROPIC_", "@example.com"]) {
        expect(log.text, secret).not.toContain(secret);
        expect(engine.output(), secret).not.toContain(secret);
        expect(captured.body.replaceAll("first@example.com", ""), secret).not.toContain(secret);
        expect(switched.body, secret).not.toContain(secret);
      }
      expect(log.mode & 0o777).toBe(0o600);
    }),
);

it.live.skipIf(process.platform === "win32")(
  "[parity:F9] a login that died is switched away from at once, and the agents say so",
  () =>
    Effect.gen(function* () {
      // Account A has plenty of room: only its dead login can make the engine leave it.
      const { engine, call, api, store } = yield* makeAccountsFork(
        {
          A: { email: "first@example.com", five: 5, week: 5 },
          B: { email: "second@example.com", five: 10, week: 10 },
        },
        { AGENTVILLE_SAMPLE_MS: "500" },
      );
      const post = Effect.fnUntraced(function* (path: string, body: unknown = {}) {
        const response = yield* call(path, { body });
        expect(response.status, `${path}: ${response.body}`).toBe(200);
        return response.body;
      });
      const signedInAs = () => NodeFS.readFileSync(store, "utf8");
      const [first, second] = [signedInAs(), api.cred("B")];
      // Off while the accounts are set up: the home starts on the pool, which it would leave itself.
      yield* post("/autoswitch", { enabled: false });
      yield* post("/accounts/capture");
      yield* post("/accounts/add/start");
      NodeFS.writeFileSync(store, second);
      yield* post("/accounts/add/finish");
      const { confirm } = JSON.parse((yield* call("/account")).body) as { confirm: string };
      yield* post("/account/switch", { to: UUID.A, confirm });
      expect(signedInAs()).toBe(first);

      // Claude Code could not renew the login: it is long past its end, and agents worked since.
      const login = JSON.parse(first) as { claudeAiOauth: Record<string, unknown> };
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const expiresAt = now - 20 * 60_000;
      NodeFS.writeFileSync(
        store,
        JSON.stringify({ claudeAiOauth: { ...login.claudeAiOauth, expiresAt } }),
      );
      yield* post("/autoswitch", { enabled: true });
      const report = yield* Effect.promise(() =>
        engine.until<{ autoSwitch: { last: { why: string } | null } }>(
          "/spend",
          ({ autoSwitch }) => autoSwitch.last?.why === "login_expired",
        ),
      );
      // As the page reads it: the reason, and that no job restarts (each picks up the new login).
      const shown = yield* decodeSpend(JSON.parse((yield* call("/spend")).body));
      expect(report.autoSwitch.last).toMatchObject({ from: UUID.A, to: UUID.B, restored: false });
      expect(shown.autoSwitch.last).toMatchObject({
        why: "login_expired",
        fromLabel: "first@example.com",
        toLabel: "second@example.com",
        respawned: 0,
      });
      expect(signedInAs()).toBe(second);
      yield* Effect.promise(() =>
        engine.until<{ agents: ReadonlyArray<{ notice?: { message: string } | null }> }>(
          "/agents",
          ({ agents }) =>
            agents.some((agent) =>
              agent.notice?.message.includes(
                "Login for first@example.com expired; switched to second@example.com.",
              ),
            ),
        ),
      );
    }),
);
