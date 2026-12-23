// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- The dev-engine test drives an external Node engine with an isolated home and PID.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import type { BridgeClientMessage } from "@t3tools/agentville-contracts";
import {
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  type BridgeActions,
  handleEngineFrame,
  makeSwitchRelease,
  threadActions,
  type ThreadOps,
} from "./AgentvilleBridgeCommands.ts";
import { connect } from "./AgentvilleBridge.ts";
import { claudeSignInRefusal, MANAGED_BY_AGENTVILLE } from "./AgentvilleBridgeAuthGuard.ts";

const SECRET = "private message text 🧪";

const recordingActions = () => {
  const calls: Array<string> = [];
  const actions: BridgeActions = {
    deliver: (threadId, requestId, text) =>
      Effect.sync(() => void calls.push(`deliver ${threadId} ${requestId} ${text}`)),
    stop: (threadId) => Effect.sync(() => void calls.push(`stop ${threadId}`)),
    continue: (threadId, _requestId, text) =>
      Effect.sync(() => void calls.push(`continue ${threadId} ${text}`)),
    accountSwitched: (change) =>
      Effect.sync(() => {
        calls.push(`switched ${change.at} ${change.seq ?? "-"}`);
        return [{ environmentId: "local", threadId: "thread-1", outcome: "released" as const }];
      }),
  };
  return { calls, actions };
};

const run = (actions: BridgeActions, frame: unknown) =>
  Effect.gen(function* () {
    const replies: Array<BridgeClientMessage> = [];
    yield* handleEngineFrame("local", actions, JSON.stringify(frame), (message) =>
      replies.push(message),
    );
    return replies;
  });

const request = (type: string, extra: object = {}) => ({
  type,
  id: "req-1",
  environmentId: "local",
  threadId: "thread-1",
  providerThreadId: "native-1",
  ...extra,
});

it.effect("answers each request once, with the engine's id, and ignores anything else", () =>
  Effect.gen(function* () {
    const { calls, actions } = recordingActions();
    for (const junk of [{ type: "thread.nuke", id: "x" }, { nope: 1 }, "not json"]) {
      const replies: Array<BridgeClientMessage> = [];
      yield* handleEngineFrame(
        "local",
        actions,
        typeof junk === "string" ? junk : JSON.stringify(junk),
        (m) => replies.push(m),
      );
      assert.deepStrictEqual(replies, []);
    }
    yield* handleEngineFrame("local", actions, new Uint8Array([1]), () => assert.fail("binary"));
    assert.deepStrictEqual(yield* run(actions, request("thread.deliver", { text: "hi" })), [
      { type: "result", id: "req-1", ok: true },
    ]);
    assert.deepStrictEqual(yield* run(actions, request("thread.stop")), [
      { type: "result", id: "req-1", ok: true },
    ]);
    assert.deepStrictEqual(yield* run(actions, request("thread.continue")), [
      { type: "result", id: "req-1", ok: true },
    ]);
    assert.deepStrictEqual(calls, [
      "deliver thread-1 req-1 hi",
      "stop thread-1",
      "continue thread-1 continue",
    ]);
  }),
);

it.effect("refuses another environment's thread and an empty message without acting", () =>
  Effect.gen(function* () {
    const { calls, actions } = recordingActions();
    const other = yield* run(
      actions,
      request("thread.deliver", { environmentId: "other", text: "x" }),
    );
    assert.deepStrictEqual(other, [
      { type: "result", id: "req-1", ok: false, detail: "Not a thread of this Agentville Code" },
    ]);
    const none = yield* run(actions, request("thread.stop", { threadId: null }));
    assert.isFalse(none[0]?.type === "result" && none[0].ok);
    const empty = yield* run(actions, request("thread.deliver", { text: "  " }));
    assert.deepStrictEqual(empty, [
      { type: "result", id: "req-1", ok: false, detail: "Nothing to send" },
    ]);
    assert.deepStrictEqual(calls, []);
  }),
);

it.effect("answers account.switched with the switch report when it has an id", () =>
  Effect.gen(function* () {
    const { calls, actions } = recordingActions();
    const switched = { type: "account.switched", at: 1, profile: "personal", reason: "switch" };
    assert.deepStrictEqual(yield* run(actions, { ...switched, id: "sw-1", seq: 4 }), [
      {
        type: "result",
        id: "sw-1",
        ok: true,
        threads: [{ environmentId: "local", threadId: "thread-1", outcome: "released" }],
      },
    ]);
    // An engine before the switch report sends no id: the release still happens, unanswered.
    assert.deepStrictEqual(yield* run(actions, switched), []);
    assert.deepStrictEqual(calls, ["switched 1 4", "switched 1 -"]);
  }),
);

it.effect("a failing action is a plain refusal that never echoes the message", () =>
  Effect.gen(function* () {
    const { actions } = recordingActions();
    const failing = {
      ...actions,
      deliver: () => Effect.die(new Error(SECRET)),
    } satisfies BridgeActions;
    const replies = yield* run(failing, request("thread.deliver", { text: SECRET }));
    assert.deepStrictEqual(replies, [
      { type: "result", id: "req-1", ok: false, detail: "Agentville Code couldn't do that" },
    ]);
    assert.notInclude(JSON.stringify(replies), SECRET);
  }),
);

const now = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const shell = (overrides: object = {}) => ({
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  status: "idle" as const,
  activityRunStatus: null,
  lastErrorClass: null,
  latestRunId: RunId.make("run-1"),
  archivedAt: null,
  deletedAt: null,
  ...overrides,
});

const fakeOps = (thread: ReturnType<typeof shell> | null, fail = false) => {
  const sent: Array<unknown> = [];
  const dispatched: Array<unknown> = [];
  const ops: ThreadOps<never, string, never> = {
    shell: () => Effect.succeed(thread),
    send: (input) =>
      fail
        ? Effect.fail(SECRET)
        : Effect.sync(() => void sent.push({ ...input, thread: input.thread.id })),
    dispatch: (command) => Effect.sync(() => void dispatched.push(command)),
  };
  return { sent, dispatched, actions: threadActions(ops) };
};

it.effect("deliver sends the text on T3's own send path, with ids from the request", () =>
  Effect.gen(function* () {
    const ops = fakeOps(shell());
    assert.strictEqual(
      yield* ops.actions.deliver(ThreadId.make("thread-1"), "r1", "hello"),
      undefined,
    );
    assert.deepStrictEqual(ops.sent, [
      {
        thread: "thread-1",
        commandId: "agentville:deliver:r1",
        messageId: "agentville:r1",
        text: "hello",
      },
    ]);
    for (const [thread, why] of [
      [null, "No such thread"],
      [shell({ deletedAt: now }), "No such thread"],
      [shell({ archivedAt: now }), "The thread is archived"],
    ] as const) {
      const missing = fakeOps(thread);
      assert.strictEqual(yield* missing.actions.deliver(ThreadId.make("thread-1"), "r", "x"), why);
      assert.deepStrictEqual(missing.sent, []);
    }
    const failing = fakeOps(shell(), true);
    assert.strictEqual(
      yield* failing.actions.deliver(ThreadId.make("thread-1"), "r", "x"),
      "Agentville Code couldn't do that",
    );
  }),
);

it.effect("stop dispatches T3's thread.stop", () =>
  Effect.gen(function* () {
    const ops = fakeOps(shell({ status: "running" }));
    assert.strictEqual(yield* ops.actions.stop(ThreadId.make("thread-1"), "r2"), undefined);
    assert.deepStrictEqual(ops.dispatched, [
      {
        type: "thread.stop",
        commandId: "agentville:stop:r2",
        threadId: "thread-1",
        reason: "Stopped from Agentville",
      },
    ]);
  }),
);

it.effect(
  "continue: a plain message, a usage-limit stop included; nothing for a running thread",
  () =>
    Effect.gen(function* () {
      // The real Orchestrator path for a usage-limit stop is in AgentvilleBridgeContinue.test.ts.
      const limited = fakeOps(shell({ status: "failed", lastErrorClass: "usage_limit" }));
      assert.strictEqual(
        yield* limited.actions.continue(ThreadId.make("thread-1"), "r3", "continue"),
        undefined,
      );
      assert.deepStrictEqual(limited.sent, [
        {
          thread: "thread-1",
          commandId: "agentville:deliver:r3",
          messageId: "agentville:r3",
          text: "continue",
        },
      ]);
      assert.deepStrictEqual(limited.dispatched, []);
      const running = fakeOps(shell({ status: "running", activityRunStatus: "running" }));
      yield* running.actions.continue(ThreadId.make("thread-1"), "r4", "continue");
      assert.deepStrictEqual([running.sent, running.dispatched], [[], []]);
    }),
);

// The account-switch release, against the real session manager.
const projectId = ProjectId.make("project-switch");
const claude = ProviderInstanceId.make("claudeAgent");
const driver = ProviderDriverKind.make("claudeAgent");
const modelSelection = { instanceId: claude, model: "claude-sonnet-4-6" };

const sessionAdapter = (
  onRelease: () => void,
  releaseGate: Effect.Effect<void>,
): ProviderAdapter.ProviderAdapter["Service"] => ({
  instanceId: claude,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: (openInput) =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => releaseGate.pipe(Effect.andThen(Effect.sync(onRelease))));
      const unsupported = () => Effect.die("unused in AgentvilleBridgeCommands.test");
      const runtime: ProviderAdapter.ProviderAdapterSessionRuntime = {
        instanceId: claude,
        driver,
        providerSessionId: openInput.providerSessionId,
        providerSession: {
          id: openInput.providerSessionId,
          driver,
          providerInstanceId: claude,
          status: "ready",
          cwd: openInput.runtimePolicy.cwd ?? process.cwd(),
          model: openInput.modelSelection.model,
          capabilities: CodexProviderCapabilities,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        },
        events: Stream.never,
        ensureThread: unsupported,
        resumeThread: unsupported,
        startTurn: unsupported,
        steerTurn: unsupported,
        interruptTurn: unsupported,
        respondToRuntimeRequest: unsupported,
        readThreadSnapshot: unsupported,
        rollbackThread: unsupported,
        forkThread: unsupported,
      };
      return runtime;
    }),
});

const seedThread = Effect.fn("seedSwitchThread")(function* (index: number) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const threadId = ThreadId.make(`thread-${index}`);
  const providerThreadId = ProviderThreadId.make(`provider-thread-${index}`);
  const providerSessionId = ProviderSessionId.make(`provider-session-${index}`);
  yield* projections.apply({
    id: EventId.make(`seed:thread:${index}`),
    type: "thread.created",
    threadId,
    occurredAt: now,
    payload: {
      id: threadId,
      projectId,
      title: `Thread ${index}`,
      providerInstanceId: claude,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
      activeProviderThreadId: providerThreadId,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
  });
  yield* projections.apply({
    id: EventId.make(`seed:provider-thread:${index}`),
    type: "provider-thread.updated",
    threadId,
    occurredAt: now,
    payload: {
      id: providerThreadId,
      driver,
      providerInstanceId: claude,
      providerSessionId,
      appThreadId: threadId,
      ownerNodeId: null,
      nativeThreadRef: { driver, nativeId: `native:${index}`, strength: "strong" },
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: 1,
      lastRunOrdinal: 1,
      handoffIds: [],
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
    },
  });
  yield* sessions.open({
    threadId,
    providerSessionId,
    modelSelection,
    runtimePolicy: { cwd: process.cwd(), runtimeMode: "full-access", interactionMode: "default" },
  });
  return { threadId, providerThreadId, providerSessionId };
});

const withSessions = <A, E>(
  body: (
    released: () => number,
  ) => Effect.Effect<
    A,
    E,
    ProjectionStore.ProjectionStoreV2 | ProviderSessionManager.ProviderSessionManagerV2
  >,
  /** Each session's teardown waits for this first (a slow release). */
  releaseGate: Effect.Effect<void> = Effect.void,
) => {
  let released = 0;
  const layer = ProviderReplayHarness.layerWithRegistry(
    { name: "agentville-switch" },
    ProviderAdapterRegistry.layerFromAdapters([
      sessionAdapter(() => void (released += 1), releaseGate),
    ]),
    {
      databaseLayer: SqlitePersistence.layerMemory,
      runEffectWorker: false,
      settings: { providerInstances: { [claude]: { driver, enabled: true } } },
    },
  );
  return body(() => released).pipe(Effect.provide(layer));
};

const switchRelease = (
  instances: ReadonlySet<ProviderInstanceId>,
  options: { readonly gaveUp?: Array<string>; readonly retryForMs?: number } = {},
) =>
  Effect.gen(function* () {
    return yield* makeSwitchRelease({
      environmentId: "local",
      sessions: yield* ProviderSessionManager.ProviderSessionManagerV2,
      projections: yield* ProjectionStore.ProjectionStoreV2,
      onSwitchedLogin: Effect.succeed(instances),
      onGaveUp: (threadIds) => Effect.sync(() => void options.gaveUp?.push(...threadIds)),
      ...(options.retryForMs === undefined ? {} : { retryForMs: options.retryForMs }),
    });
  });

/** A login change after the release was made (its sessions are older than this). */
const change = (seq: number) =>
  Clock.currentTimeMillis.pipe(Effect.map((at) => ({ at: at + 1, seq })));

it.live(
  "[parity:F6] a switch releases an idle session at once and a busy one at its turn end",
  () =>
    withSessions((released) =>
      Effect.gen(function* () {
        const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const idle = yield* seedThread(1);
        const busy = yield* seedThread(2);
        // A turn is running on the second session until `turnEnds` completes.
        const turnEnds = yield* Deferred.make<void>();
        const turnStarted = yield* Deferred.make<void>();
        const turn = yield* sessions
          .holdForTurnStart(
            {
              providerSessionId: busy.providerSessionId,
              providerThreadId: busy.providerThreadId,
              runOrdinal: 1,
            },
            Deferred.succeed(turnStarted, undefined).pipe(Effect.andThen(Deferred.await(turnEnds))),
          )
          .pipe(Effect.forkScoped);
        yield* Deferred.await(turnStarted);

        const release = yield* switchRelease(new Set([claude]));
        const report = yield* release.accountSwitched(yield* change(1));
        assert.deepStrictEqual(
          report.toSorted((a, b) => a.threadId.localeCompare(b.threadId)),
          [
            { environmentId: "local", threadId: idle.threadId, outcome: "released" },
            { environmentId: "local", threadId: busy.threadId, outcome: "waiting" },
          ],
        );
        assert.strictEqual(released(), 1, "only the idle session was released");
        assert.isFalse(yield* sessions.isLive(idle.providerSessionId));
        assert.isTrue(yield* sessions.isLive(busy.providerSessionId));
        assert.strictEqual(yield* release.waiting, 1);

        // Still in its turn: a retry keeps it.
        yield* release.retryNow;
        assert.strictEqual(released(), 1);
        // The turn ends: the next retry releases it.
        yield* Deferred.succeed(turnEnds, undefined);
        yield* Fiber.join(turn);
        yield* release.retryNow;
        assert.strictEqual(released(), 2);
        assert.isFalse(yield* sessions.isLive(busy.providerSessionId));
        assert.strictEqual(yield* release.waiting, 0);
      }).pipe(Effect.scoped),
    ),
);

it.live("a switch leaves sessions on another Claude login alone", () =>
  withSessions((released) =>
    Effect.gen(function* () {
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const thread = yield* seedThread(3);
      const release = yield* switchRelease(new Set());
      assert.deepStrictEqual(yield* release.accountSwitched(yield* change(1)), []);
      assert.strictEqual(released(), 0);
      assert.isTrue(yield* sessions.isLive(thread.providerSessionId));
    }).pipe(Effect.scoped),
  ),
);

it.live(
  "a change handled already, an older one, or one from before this server started releases nothing",
  () =>
    withSessions((released) =>
      Effect.gen(function* () {
        yield* seedThread(4);
        const release = yield* switchRelease(new Set([claude]));
        const now = yield* Clock.currentTimeMillis;
        assert.deepStrictEqual(yield* release.accountSwitched({ at: now - 60_000, seq: 9 }), []);
        assert.strictEqual(released(), 0, "every open session is newer than that change");
        const first = { at: now + 1, seq: 2 };
        assert.lengthOf(yield* release.accountSwitched(first), 1);
        assert.strictEqual(released(), 1);
        // The same change again (sent again on reconnect), and an older one arriving late.
        const fresh = yield* seedThread(5);
        assert.deepStrictEqual(yield* release.accountSwitched(first), []);
        assert.deepStrictEqual(yield* release.accountSwitched({ at: now + 1, seq: 1 }), []);
        assert.strictEqual(released(), 1);
        // A newer one (an Undo) releases what opened since.
        assert.deepStrictEqual(yield* release.accountSwitched({ at: now + 1, seq: 3 }), [
          { environmentId: "local", threadId: fresh.threadId, outcome: "released" },
        ]);
        assert.strictEqual(released(), 2);
        // `seq` orders first: a higher one counts even with an earlier clock reading.
        const third = yield* seedThread(10);
        assert.deepStrictEqual(yield* release.accountSwitched({ at: now + 1, seq: 4 }), [
          { environmentId: "local", threadId: third.threadId, outcome: "released" },
        ]);
        // An engine that lost its record starts at 1 again: a later change still counts.
        const fourth = yield* seedThread(11);
        assert.deepStrictEqual(yield* release.accountSwitched({ at: now + 5_000, seq: 1 }), [
          { environmentId: "local", threadId: fourth.threadId, outcome: "released" },
        ]);
        assert.strictEqual(released(), 4);
      }).pipe(Effect.scoped),
    ),
);

it.live(
  "releases share one 3 second budget; one still tearing down is reported waiting, then leaves the list",
  () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      yield* withSessions(
        (released) =>
          Effect.gen(function* () {
            const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
            const slow = [yield* seedThread(6), yield* seedThread(7)];
            const release = yield* switchRelease(new Set([claude]));
            // Two teardowns blocked: serial waits would take 6 seconds, past the engine's 5.
            const report = yield* release
              .accountSwitched(yield* change(1))
              .pipe(Effect.timeoutOption("4500 millis"));
            assert.isTrue(Option.isSome(report), "answered within the engine's window");
            assert.deepStrictEqual(
              Option.getOrThrow(report).map((item) => item.outcome),
              ["waiting", "waiting"],
              "not claimed released before it is",
            );
            assert.strictEqual(yield* release.waiting, 2);
            yield* Deferred.succeed(gate, undefined);
            // The teardowns started at the switch finish by themselves.
            yield* Effect.promise(() => expect.poll(released, { timeout: 5_000 }).toBe(2));
            for (const thread of slow)
              assert.isFalse(yield* sessions.isLive(thread.providerSessionId));
            yield* release.retryNow;
            assert.strictEqual(yield* release.waiting, 0);
            assert.strictEqual(released(), 2);
          }).pipe(Effect.scoped),
        Deferred.await(gate),
      );
    }),
);

it.live("a busy session waited on too long leaves the list, and the engine is told", () =>
  withSessions(() =>
    Effect.gen(function* () {
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const busy = yield* seedThread(8);
      const turnStarted = yield* Deferred.make<void>();
      yield* sessions
        .holdForTurnStart(
          {
            providerSessionId: busy.providerSessionId,
            providerThreadId: busy.providerThreadId,
            runOrdinal: 1,
          },
          Deferred.succeed(turnStarted, undefined).pipe(Effect.andThen(Effect.never)),
        )
        .pipe(Effect.forkScoped);
      yield* Deferred.await(turnStarted);
      const gaveUp: Array<string> = [];
      const release = yield* switchRelease(new Set([claude]), { gaveUp, retryForMs: -1 });
      assert.deepStrictEqual(
        (yield* release.accountSwitched(yield* change(1))).map((item) => item.outcome),
        ["waiting"],
      );
      yield* release.retryNow;
      assert.deepStrictEqual(gaveUp, [busy.threadId]);
      assert.strictEqual(yield* release.waiting, 0);
      assert.isTrue(yield* sessions.isLive(busy.providerSessionId), "never torn down mid-turn");
    }).pipe(Effect.scoped),
  ),
);

// Across processes: a dev engine (temp HOME, temp data dir, fixture Claude home and fake `claude`,
// bridge on, never port 5275) switches accounts and delivers a message; this side answers with the
// real switch release over the real session manager. Set AGENTVILLE_TEST_ENGINE_CLONE to an
// Agentville checkout with the switch report to run it.
const clone = process.env.AGENTVILLE_TEST_ENGINE_CLONE;
const path = process.env.PATH;

interface AccountHome {
  readonly env: Record<string, string>;
  readonly files: Record<string, string>;
}
interface EngineInfo {
  readonly pid?: number;
  readonly bridge?: {
    readonly enabled: boolean;
    readonly connected?: boolean;
    readonly threads?: number;
  };
}

async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = address && typeof address === "object" ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

async function getJson<A>(url: string): Promise<A | null> {
  const response = await fetch(url, { redirect: "error" }).catch(() => null);
  return response?.ok ? ((await response.json()) as A) : null;
}

async function postJson(url: string, origin: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Starts the dev engine; the caller's scope stops it, by its PID, and removes its folders. */
async function startDevEngine(cloneDir: string) {
  const port = await freePort();
  if (port === 0 || port === 5275) throw new Error("No dev port");
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bridge-switch-"));
  // Short, for socket paths.
  const sockets = await NodeFSP.mkdtemp("/tmp/agv-bsw-");
  const fixture = (await import(NodePath.join(cloneDir, "test/fixtures/account-home.mjs"))) as {
    readonly makeAccountHome: (root: string) => AccountHome;
  };
  const home = fixture.makeAccountHome(root);
  // Every fixture job at a turn boundary, so the switch itself does not wait.
  for (const job of ["aaaa0001", "aaaa0002"]) {
    const file = home.files[job]!;
    const state = JSON.parse(await NodeFSP.readFile(file, "utf8")) as object;
    await NodeFSP.writeFile(file, JSON.stringify({ ...state, tempo: "idle" }));
  }
  const dataDir = NodePath.join(root, "data");
  const child = NodeChildProcess.spawn(process.execPath, ["server/cli.mjs"], {
    cwd: cloneDir,
    stdio: "ignore",
    env: {
      PATH: path,
      ...home.env,
      HOME: root,
      AGENTVILLE_PORT: String(port),
      AGENTVILLE_DATA_DIR: dataDir,
      AGENTVILLE_ENGINE_BRIDGE: "1",
      AGENTVILLE_UPDATE_CHECK: "0",
      AGENTVILLE_HEADLESS: "1",
      AGENTVILLE_TEST: "1",
      AGENTVILLE_ACCOUNT_POLL_MS: "30",
      AGENTVILLE_ACCOUNT_IDLE_MAX_MS: "2000",
      // Sending on: peer sockets would live in this temp folder only (none exist).
      AGENTVILLE_FLEET_SOCKET_ROOT: sockets,
    },
  });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const stop = async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      process.kill(child.pid, "SIGKILL");
    }
    await exited;
    await NodeFSP.rm(root, { recursive: true, force: true });
    await NodeFSP.rm(sockets, { recursive: true, force: true });
  };
  const baseUrl = `http://127.0.0.1:${port}`;
  const info = async () => {
    const body = await getJson<EngineInfo>(baseUrl + "/api/engine");
    return body?.pid === child.pid ? body : null;
  };
  return {
    baseUrl,
    dataDir,
    info,
    stop,
    get: <A>(route: string) => getJson<A>(baseUrl + route),
    post: (route: string, body: unknown) => postJson(baseUrl + route, baseUrl, body),
  };
}

const sessionOf = (job: string) => `${job}-0000-4000-8000-000000000000`;

it.live.skipIf(!clone)(
  "[parity:F6][parity:B16] a dev engine's switch releases idle sessions at once and busy ones at turn end; a message reaches a Replay thread",
  () =>
    withSessions((released) =>
      Effect.gen(function* () {
        const engine = yield* Effect.acquireRelease(
          Effect.promise(() => startDevEngine(clone!)),
          (started) => Effect.promise(started.stop),
        );
        yield* Effect.promise(() =>
          expect
            .poll(async () => (await engine.info())?.bridge?.enabled, { timeout: 10_000 })
            .toBe(true),
        );
        const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const idle = yield* seedThread(1);
        const busy = yield* seedThread(2);
        const turnEnds = yield* Deferred.make<void>();
        const turnStarted = yield* Deferred.make<void>();
        yield* sessions
          .holdForTurnStart(
            {
              providerSessionId: busy.providerSessionId,
              providerThreadId: busy.providerThreadId,
              runOrdinal: 1,
            },
            Deferred.succeed(turnStarted, undefined).pipe(Effect.andThen(Deferred.await(turnEnds))),
          )
          .pipe(Effect.forkScoped);
        yield* Deferred.await(turnStarted);

        // This side of the bridge: the real switch release, and deliver on T3's send path.
        const release = yield* switchRelease(new Set([claude]));
        const delivered: Array<string> = [];
        const replay = ThreadId.make("thread-3");
        const actions: BridgeActions = {
          ...threadActions<never, never, never>({
            shell: (threadId) => Effect.succeed(threadId === replay ? shell({ id: replay }) : null),
            send: (input) =>
              Effect.sync(() => void delivered.push(`${input.thread.id} ${input.text}`)),
            dispatch: () => Effect.void,
          }),
          accountSwitched: release.accountSwitched,
        };
        // One connection to the engine, answered by this side's real handling.
        const attach = Effect.gen(function* () {
          const socket = yield* connect(
            {
              baseUrl: engine.baseUrl,
              status: Effect.promise(async () => {
                const info = await engine.info();
                return {
                  health: "ok",
                  engine: info?.bridge ? { bridge: { enabled: info.bridge.enabled } } : null,
                };
              }),
            },
            NodePath.join(engine.dataDir, "engine-bridge.token"),
          );
          if (!socket) return yield* Effect.die("Dev bridge idle");
          const reply = (message: BridgeClientMessage) => {
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
          };
          yield* Stream.callback<unknown>((queue) =>
            Effect.sync(() => {
              socket.onmessage = (event) => void Queue.offerUnsafe(queue, event.data);
            }),
          ).pipe(
            Stream.runForEach((data) => handleEngineFrame("local", actions, data, reply)),
            Effect.forkScoped,
          );
          yield* Effect.callback<void>((resume) => {
            socket.onopen = () => resume(Effect.void);
          }).pipe(Effect.timeout("3 seconds"));
          return socket;
        });
        const socket = yield* attach;
        const at = yield* Clock.currentTimeMillis;
        const fact = (
          threadId: string,
          providerThreadId: string | null,
          provider: string,
          title: string,
        ) => ({
          environmentId: "local",
          threadId,
          providerThreadId,
          provider,
          providerInstance: provider === "claude" ? "claudeAgent" : provider,
          title,
          projectPath: "/work/demo",
          parentThreadId: null,
          runStatus: "idle",
          needsYou: null,
          settled: false,
          updatedAt: at,
          limitStopAt: 0,
        });
        socket.send(
          JSON.stringify({
            type: "threads.replace",
            environmentId: "local",
            threads: [
              fact("thread-1", sessionOf("aaaa0001"), "claude", "Idle thread"),
              fact("thread-2", sessionOf("aaaa0002"), "claude", "Busy thread"),
              fact("thread-3", null, "replay", "Replay thread"),
            ],
          }),
        );

        // B16: a message to the Replay villager arrives through thread.deliver.
        const villager = "t3:local:thread-3";
        yield* Effect.promise(() =>
          expect
            .poll(
              async () => {
                const body = await engine.get<{
                  agents: Array<{ id: string; messageWhy?: string }>;
                }>("/api/agents");
                return body?.agents.some((agent) => agent.id === villager && !agent.messageWhy);
              },
              { timeout: 10_000 },
            )
            .toBe(true),
        );
        const preview = yield* Effect.promise(() =>
          engine.post("/api/message/preview", { id: villager, text: "hello replay" }),
        );
        assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
        const sent = yield* Effect.promise(() =>
          engine.post("/api/message/send", { confirm: preview.body.confirm }),
        );
        assert.match(String(sent.body.status), /^sent/);
        assert.deepStrictEqual(delivered, ["thread-3 hello replay"]);

        // F6: a real switch on the engine. The idle session goes at once, the busy one waits.
        const status = yield* Effect.promise(() => engine.get<{ confirm: string }>("/api/account"));
        const switched = yield* Effect.promise(() =>
          engine.post("/api/account/switch", { to: "personal", confirm: status?.confirm }),
        );
        assert.strictEqual(switched.status, 200, JSON.stringify(switched.body));
        const rows = (switched.body.t3 ?? []) as Array<{ name: string; status: string }>;
        assert.deepStrictEqual(rows.map((row) => `${row.name}: ${row.status}`).toSorted(), [
          "Busy thread: waiting",
          "Idle thread: released",
        ]);
        assert.strictEqual(released(), 1);
        assert.isFalse(yield* sessions.isLive(idle.providerSessionId));
        assert.isTrue(yield* sessions.isLive(busy.providerSessionId));

        // The turn ends: the retry loop releases it without another switch.
        yield* Deferred.succeed(turnEnds, undefined);
        yield* Effect.promise(() => expect.poll(released, { timeout: 10_000 }).toBe(2));
        assert.isFalse(yield* sessions.isLive(busy.providerSessionId));

        // A change while this side is away (an Undo with the bridge down) reaches it on reconnect.
        const later = yield* seedThread(9);
        socket.close();
        yield* Effect.promise(() =>
          expect
            .poll(async () => (await engine.info())?.bridge?.connected, { timeout: 10_000 })
            .toBe(false),
        );
        const undone = yield* Effect.promise(() => engine.post("/api/account/undo", {}));
        assert.strictEqual(undone.status, 200, JSON.stringify(undone.body));
        assert.isTrue(yield* sessions.isLive(later.providerSessionId), "nobody told it yet");
        yield* attach;
        yield* Effect.promise(() => expect.poll(released, { timeout: 10_000 }).toBe(3));
        assert.isFalse(yield* sessions.isLive(later.providerSessionId));
        const kept = yield* Effect.promise(async () =>
          JSON.parse(
            await NodeFSP.readFile(NodePath.join(engine.dataDir, "t3-switch.json"), "utf8"),
          ),
        );
        assert.deepInclude(kept, { reason: "undo", acked: true });

        // T3 sign-out is refused while this engine keeps saved accounts, allowed with none.
        const guard = claudeSignInRefusal({
          environment: {},
          home: "/home/someone",
          baseUrl: engine.baseUrl,
        });
        assert.isUndefined(yield* guard);
        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(engine.dataDir, "accounts.json"),
            JSON.stringify([{ id: "acct-test-0001", provider: "claude", label: "Work" }]),
          ),
        );
        assert.strictEqual(yield* guard, MANAGED_BY_AGENTVILLE);
      }).pipe(Effect.scoped),
    ),
);
