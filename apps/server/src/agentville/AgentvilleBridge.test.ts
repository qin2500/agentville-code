// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- Probe an external Node engine with an isolated home and PID.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { DateTime, Effect } from "effect";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import { connect, inbound, publisher } from "./AgentvilleBridge.ts";

const thread = {
  lineage: {
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: ThreadId.make("thread-1"),
  },
  id: ThreadId.make("thread-1"),
  providerInstanceId: ProviderInstanceId.make("replay"),
  worktreePath: null,
  status: "running",
  pendingRuntimeRequest: null,
  settledOverride: null,
  updatedAt: DateTime.makeUnsafe(1000),
} as const;
const metadata = {
  threadId: thread.id,
  provider: "replay",
  providerThreadId: "native-1",
  projectPath: "/project",
  chosenTitle: "Review",
};

it("replaces on attach, suppresses unchanged rows and patches changes and removals", () => {
  const frames: unknown[] = [];
  const publish = publisher("local", (frame) => frames.push(frame));
  publish([thread], [metadata]);
  publish([thread], [metadata]);
  publish([{ ...thread, status: "failed" }], [metadata]);
  publish([], []);
  const fact = {
    environmentId: "local",
    parentThreadId: null,
    threadId: "thread-1",
    provider: "replay",
    providerInstance: "replay",
    providerThreadId: "native-1",
    projectPath: "/project",
    title: "Review",
    updatedAt: 1000,
    runStatus: "running",
    settled: false,
    needsYou: null,
  };
  expect(frames).toEqual([
    { type: "threads.replace", environmentId: "local", threads: [fact] },
    {
      type: "threads.patch",
      environmentId: "local",
      upsert: [{ ...fact, runStatus: "error" }],
      remove: [],
    },
    { type: "threads.patch", environmentId: "local", upsert: [], remove: ["thread-1"] },
  ]);
});

it("never serializes message, prompt-derived title, tool output or inbound details", () => {
  const frames: string[] = [];
  const publish = publisher("local", (frame) => frames.push(JSON.stringify(frame)));
  for (let i = 0; i < 100; i++) {
    const text = "private-" + i + "-🧪";
    const row = {
      ...thread,
      updatedAt: DateTime.makeUnsafe(i + 1),
      title: text,
      latestVisibleMessage: { text },
      messages: [{ text }],
      prompt: text,
      toolOutput: text,
      lastError: text,
    };
    publish([row], [{ ...metadata, chosenTitle: null }]);
    expect(frames[i]).not.toContain(text);
    expect(inbound(JSON.stringify({ type: "thread.deliver", text }))).not.toContain(text);
    expect(inbound(JSON.stringify({ type: "release.result", ok: false, detail: text }))).toBe(
      "Agentville release failed",
    );
  }
  expect(frames).toHaveLength(100);
});

it.live("stays idle with the flag off or the token missing", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bridge-idle-"))),
      (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
    );
    const path = NodePath.join(dir, "engine-bridge.token");
    for (const enabled of [true, false]) {
      if (!enabled)
        yield* Effect.promise(() => NodeFSP.writeFile(path, "x".repeat(43), { mode: 0o600 }));
      const status = Effect.succeed({ health: "ok", engine: { bridge: { enabled } } });
      expect(yield* connect({ status, baseUrl: "http://127.0.0.1:1" }, path)).toBeUndefined();
    }
  }),
);

// Requires an installed temporary engine clone and permission to bind loopback.
const clone = process.env.AGENTVILLE_TEST_ENGINE_CLONE;
const path = process.env.PATH;
it.live.skipIf(!clone)("attaches to an isolated dev engine and registers a Replay thread", () =>
  Effect.gen(function* () {
    const probe = NodeNet.createServer();
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          probe.once("error", reject);
          probe.listen(0, "127.0.0.1", resolve);
        }),
    );
    const address = probe.address();
    yield* Effect.promise(() => new Promise<void>((resolve) => probe.close(() => resolve())));
    if (!address || typeof address === "string" || address.port === 5275)
      throw new Error("No dev port");
    const baseUrl = "http://127.0.0.1:" + address.port;
    const dir = yield* Effect.promise(() =>
      NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bridge-engine-")),
    );
    const child = NodeChildProcess.spawn(process.execPath, ["server/cli.mjs"], {
      cwd: clone,
      stdio: "ignore",
      env: {
        PATH: path,
        HOME: dir,
        AGENTVILLE_PORT: String(address.port),
        AGENTVILLE_DATA_DIR: dir,
        AGENTVILLE_ENGINE_BRIDGE: "1",
        AGENTVILLE_UPDATE_CHECK: "0",
        AGENTVILLE_HEADLESS: "1",
      },
    });
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        if (child.pid && child.exitCode === null && child.signalCode === null)
          process.kill(child.pid, "SIGKILL");
        await exited;
        await NodeFSP.rm(dir, { recursive: true, force: true });
      }),
    );
    const info = async () => {
      const response = await fetch(baseUrl + "/api/engine", { redirect: "error" });
      const body = (await response.json()) as {
        pid: number;
        bridge: { enabled: boolean; threads: number };
      };
      if (body.pid !== child.pid) throw new Error("Unexpected engine");
      return body;
    };
    yield* Effect.promise(() =>
      expect
        .poll(async () => (await info().catch(() => null))?.bridge.enabled, { timeout: 10000 })
        .toBe(true),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const status = Effect.promise(async () => ({ health: "ok", engine: await info() }));
        const socket = yield* connect(
          { baseUrl, status },
          NodePath.join(dir, "engine-bridge.token"),
        );
        if (!socket) return yield* Effect.fail("Dev bridge idle");
        yield* Effect.callback<void, string>((resume) => {
          socket.onopen = () => resume(Effect.void);
          socket.onerror = () => resume(Effect.fail("Upgrade failed"));
        }).pipe(Effect.timeout("3 seconds"));
        publisher("local", (frame) => socket.send(JSON.stringify(frame)))([thread], [metadata]);
        yield* Effect.promise(() => expect.poll(async () => (await info()).bridge.threads).toBe(1));
      }),
    );
  }),
);
