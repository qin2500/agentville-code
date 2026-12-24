// oxlint-disable-next-line effecttsgo/node-builtin-import -- Open the token without following symlinks.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Check ownership and permissions on the same file descriptor.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve the engine’s native per-user path.
import * as NodePath from "node:path";
import {
  BridgeThread,
  ENGINE_BRIDGE_PATH,
  ENGINE_BRIDGE_TOKEN_FILE,
  type BridgeClientMessage,
} from "@t3tools/agentville-contracts";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { AGENTVILLE_CODE_UNNAMED_CHAT } from "@t3tools/shared/agentvilleCodeIdentity";
import { DateTime, Effect, Exit, FileSystem, Layer, Path, Schema, Stream } from "effect";
import * as SqlClient from "effect/sql/SqlClient";
import { WebSocket } from "undici";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { makeClaudeContinuationGroupKey } from "../provider/Drivers/ClaudeHome.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import {
  handleEngineFrame,
  limitStopped,
  liveThreadOps,
  makeSwitchRelease,
  threadActions,
} from "./AgentvilleBridgeCommands.ts";
import { AgentvilleEngine } from "./AgentvilleEngine.ts";

/** What `connect` reads from `AgentvilleEngine`. */
interface Engine {
  readonly baseUrl: string;
  readonly status: Effect.Effect<{
    readonly health: string;
    readonly engine: { readonly bridge?: { readonly enabled: boolean } } | null;
  }>;
}

interface Metadata {
  threadId: string;
  provider: string | null;
  providerThreadId: string | null;
  projectPath: string | null;
  chosenTitle: string | null;
}

type Shell = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "lineage"
  | "providerInstanceId"
  | "worktreePath"
  | "status"
  | "activityRunStatus"
  | "pendingRuntimeRequest"
  | "settledOverride"
  | "updatedAt"
  | "lastErrorClass"
  | "latestRunCompletedAt"
> &
  Partial<Pick<OrchestrationV2ThreadShell, "latestRunId">>;

/** The engine's provider names: it treats `claude`, `codex` and `gemini` specially and wants lowercase. */
export const engineProvider = (driver: string | null) =>
  driver === null ? null : driver === "claudeAgent" ? "claude" : driver.toLowerCase();

function candidate(environmentId: string, thread: Shell, metadata: Metadata | undefined) {
  const kind = thread.pendingRuntimeRequest?.kind;
  return {
    environmentId,
    parentThreadId: thread.lineage.parentThreadId,
    threadId: thread.id,
    provider: engineProvider(metadata?.provider ?? null),
    providerInstance: thread.providerInstanceId,
    providerThreadId: metadata?.providerThreadId ?? null,
    projectPath: thread.worktreePath ?? metadata?.projectPath ?? null,
    // T3 can seed the default title from the first prompt.
    title: metadata?.chosenTitle?.slice(0, 120) ?? AGENTVILLE_CODE_UNNAMED_CHAT,
    runStatus:
      thread.activityRunStatus != null ||
      ["preparing", "queued", "starting", "running", "waiting"].includes(thread.status)
        ? "running"
        : thread.status === "failed"
          ? "error"
          : "idle",
    needsYou: !kind
      ? null
      : kind === "user_input" || kind === "mcp-elicitation"
        ? "question"
        : "approval",
    settled: thread.settledOverride === "settled",
    updatedAt: DateTime.toEpochMillis(thread.updatedAt),
    // The engine sends such a thread `thread.continue` after an account switch (F17).
    limitStopAt: limitStopped({
      status: thread.status,
      lastErrorClass: thread.lastErrorClass,
      latestRunId: thread.latestRunId,
    })
      ? DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt)
      : 0,
  };
}

// The allowlist is the contract: a fact with any other field, or a field of the wrong type, is not sent.
const decodeFact = Schema.decodeUnknownExit(BridgeThread);

/** The metadata-only fact for one thread, or undefined when it would not match `BridgeThread` exactly. */
export function fact(
  environmentId: string,
  thread: Shell,
  metadata: Metadata | undefined,
): BridgeThread | undefined {
  const exit = decodeFact(candidate(environmentId, thread, metadata), {
    onExcessProperty: "error",
  });
  return Exit.isSuccess(exit) ? exit.value : undefined;
}

/**
 * Per-thread metadata the shell snapshot lacks. The title is read only when the user (or an
 * explicit create) chose it; generated titles come from the first prompt and are never read.
 */
export const readMetadata = (sql: SqlClient.SqlClient) =>
  sql<Metadata>`
          SELECT t.thread_id AS threadId, p.workspace_root AS projectPath,
                 CASE WHEN json_extract(t.payload_json, '$.titleRenamed') = 1 THEN t.title END AS chosenTitle,
                 b.driver AS provider, json_extract(b.payload_json, '$.nativeThreadRef.nativeId') AS providerThreadId
          FROM orchestration_v2_projection_threads t
          LEFT JOIN projection_projects p ON p.project_id = t.project_id
          LEFT JOIN orchestration_v2_projection_provider_threads b
            ON b.provider_thread_id = t.active_provider_thread_id AND b.thread_id = t.thread_id
          WHERE t.deleted_at IS NULL AND t.archived_at IS NULL`;

export function publisher(environmentId: string, send: (message: BridgeClientMessage) => void) {
  let previous: Map<string, string> | undefined;
  return (threads: readonly Shell[], metadata: readonly Metadata[]) => {
    const byId = new Map(metadata.map((row) => [row.threadId, row]));
    const next = new Map<string, string>();
    const upsert = [];
    for (const thread of threads) {
      const row = fact(environmentId, thread, byId.get(thread.id));
      if (!row) continue;
      const encoded = JSON.stringify(row);
      next.set(row.threadId, encoded);
      if (previous?.get(row.threadId) !== encoded) upsert.push(row);
    }
    if (!previous) {
      send({ type: "threads.replace", environmentId, threads: upsert });
    } else {
      const remove = [...previous.keys()].filter((id) => !next.has(id));
      if (upsert.length || remove.length)
        send({ type: "threads.patch", environmentId, upsert, remove });
    }
    previous = next;
  };
}

function tokenPath() {
  const env = process.env;
  return (
    env.AGENTVILLE_ENGINE_BRIDGE_TOKEN ||
    NodePath.join(
      env.AGENTVILLE_DATA_DIR ||
        NodePath.join(
          env.XDG_CONFIG_HOME || NodePath.join(NodeOS.homedir(), ".config"),
          "agentville",
        ),
      ENGINE_BRIDGE_TOKEN_FILE,
    )
  );
}

export async function readToken(path: string) {
  const file = await NodeFSP.open(
    path,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 258) return;
    // Windows has no owner or mode bits; the user's profile folder protects the file there.
    if (process.getuid && (stat.mode & 0o077 || stat.uid !== process.getuid())) return;
    const token = (await file.readFile("utf8")).trim();
    return /^[A-Za-z0-9_-]{32,256}$/.test(token) ? token : undefined;
  } finally {
    await file.close();
  }
}

export const connect = Effect.fn("AgentvilleBridge.connect")(function* (
  engine: Engine,
  path = tokenPath(),
) {
  const status = yield* engine.status;
  if (status.health !== "ok" || status.engine?.bridge?.enabled !== true) return;
  const url = URL.parse(engine.baseUrl);
  if (
    !url ||
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password
  )
    return;
  const token = yield* Effect.tryPromise({
    try: () => readToken(path),
    catch: () => "Token unavailable",
  }).pipe(Effect.catch(() => Effect.void));
  if (!token) return;
  const origin = url.origin;
  const endpoint = new URL(ENGINE_BRIDGE_PATH, origin);
  endpoint.protocol = "ws:";
  return yield* Effect.acquireRelease(
    Effect.try({
      try: () => new WebSocket(endpoint, { headers: { origin, authorization: "Bearer " + token } }),
      catch: () => "Upgrade failed",
    }),
    (socket) => Effect.sync(() => socket.close()),
  );
});

/** Claude instances on the default home: the login the engine switches (PLAN 1.7). */
const onSwitchedLogin = Effect.fn("AgentvilleBridge.onSwitchedLogin")(function* (
  registry: ProviderInstanceRegistry["Service"],
) {
  // An empty environment: the default home, whatever CLAUDE_CONFIG_DIR this server inherited.
  const key = yield* makeClaudeContinuationGroupKey({ homePath: "" }, {});
  const instances = yield* registry.listInstances;
  return new Set(
    instances
      .filter(
        (instance) =>
          instance.driverKind === "claudeAgent" &&
          instance.continuationIdentity.continuationKey === key,
      )
      .map((instance) => instance.instanceId),
  );
});

/** Connects to the engine bridge when its token exists and the engine reports it enabled; idle otherwise. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const engine = yield* AgentvilleEngine;
    const projections = yield* ProjectionStoreV2;
    const orchestration = yield* OrchestratorV2;
    const threads = yield* ThreadManagementService;
    const sessions = yield* ProviderSessionManagerV2;
    const registry = yield* ProviderInstanceRegistry;
    const sql = yield* SqlClient.SqlClient;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const environmentId = yield* (yield* ServerEnvironmentIdentity).getEnvironmentId;
    // The open connection's sender, for what the fork reports on its own (a give-up); none while away.
    let sendToEngine: ((frame: BridgeClientMessage) => void) | undefined;
    const switchRelease = yield* makeSwitchRelease({
      environmentId,
      sessions,
      projections,
      onSwitchedLogin: onSwitchedLogin(registry).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      ),
      onGaveUp: (threadIds) =>
        Effect.sync(() =>
          sendToEngine?.({ type: "switch.gaveUp", environmentId, threadIds: [...threadIds] }),
        ),
    });
    const actions = {
      ...threadActions(liveThreadOps({ projections, threads })),
      accountSwitched: switchRelease.accountSwitched,
    };
    let delay = 1000;
    const session = Effect.gen(function* () {
      const socket = yield* connect(engine);
      if (!socket) return;
      const runFork = Effect.runForkWith(yield* Effect.context<never>());
      const reply = (frame: BridgeClientMessage) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
      };
      socket.onmessage = (event) =>
        runFork(handleEngineFrame(environmentId, actions, event.data, reply));
      yield* Effect.callback<void, string>((resume) => {
        socket.onopen = () => resume(Effect.void);
        socket.onclose = socket.onerror = () => resume(Effect.fail("closed"));
      }).pipe(Effect.timeout("5 seconds"));
      const closed = Effect.callback<void>((resume) => {
        socket.onclose = socket.onerror = () => resume(Effect.void);
        if (socket.readyState !== WebSocket.OPEN) resume(Effect.void);
      });
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          sendToEngine = reply;
        }),
        () =>
          Effect.sync(() => {
            if (sendToEngine === reply) sendToEngine = undefined;
          }),
      );
      const publish = publisher(environmentId, (frame) => socket.send(JSON.stringify(frame)));
      const refresh = Effect.gen(function* () {
        const snapshot = yield* projections.getShellSnapshot();
        const metadata = yield* readMetadata(sql);
        yield* Effect.try({
          try: () => publish(snapshot.threads, metadata),
          catch: () => "Send failed",
        });
        return snapshot.snapshotSequence;
      });
      yield* Effect.raceFirst(
        closed,
        Effect.gen(function* () {
          const sequence = yield* refresh;
          delay = 1000;
          yield* orchestration.streamDomainEventsFrom(sequence).pipe(
            Stream.map(() => true),
            Stream.groupedWithin(1000, "200 millis"),
            Stream.runForEach(() => refresh),
          );
        }),
      );
    }).pipe(
      Effect.scoped,
      Effect.catch(() => Effect.logDebug("Agentville bridge unavailable")),
    );
    yield* Effect.gen(function* () {
      yield* session;
      yield* Effect.sleep(delay);
      delay = Math.min(delay * 2, 30000);
    }).pipe(Effect.forever, Effect.forkScoped);
  }),
);
