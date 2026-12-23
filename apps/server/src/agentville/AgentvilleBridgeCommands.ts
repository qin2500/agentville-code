/**
 * What the engine asks of Agentville Code over the bridge: deliver a message to a thread, stop it,
 * continue it, and release Claude sessions after an account switch. Every answer is a `result` with
 * the request's id. Message text is passed on to the thread and never logged or echoed back.
 */
import {
  BridgeEngineMessage,
  type BridgeClientMessage,
  type BridgeSwitchOutcome,
} from "@t3tools/agentville-contracts";
import {
  CommandId,
  MessageId,
  type OrchestrationV2ThreadShell,
  type ProviderInstanceId,
  type ProviderSessionId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type { ProjectionStoreV2Shape } from "../orchestration-v2/ProjectionStore.ts";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import type { ProviderSessionManagerV2Shape } from "../orchestration-v2/ProviderSessionManager.ts";

/** The engine waits 15 seconds for an answer; ours comes sooner, refused when it would not. */
const ANSWER_WITHIN = "12 seconds";
/** The engine waits 5 seconds for the switch report: every release shares this one budget. */
const RELEASE_REPORT_WITHIN = "3 seconds";
/** How often sessions kept busy at a switch are tried again, and for how long. */
const RETRY_EVERY = "2 seconds";
const RETRY_FOR_MS = 6 * 60 * 60 * 1000;
const REFUSED = "Agentville Code couldn't do that";
const RELEASE_DETAIL =
  "The Claude account changed in Agentville; the next turn starts on the new login.";

const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(BridgeEngineMessage));

/** What a request does; each resolves to a refusal reason, or undefined when it was done. */
export interface BridgeActions {
  readonly deliver: (
    threadId: ThreadId,
    requestId: string,
    text: string,
  ) => Effect.Effect<string | undefined>;
  readonly stop: (threadId: ThreadId, requestId: string) => Effect.Effect<string | undefined>;
  readonly continue: (
    threadId: ThreadId,
    requestId: string,
    text: string,
  ) => Effect.Effect<string | undefined>;
  /** `at` and `seq` name the change; an older one than the newest handled releases nothing. */
  readonly accountSwitched: (change: {
    readonly at: number;
    readonly seq?: number;
  }) => Effect.Effect<ReadonlyArray<BridgeSwitchOutcome>>;
}

/** One engine frame in, at most one answer out. Unknown or malformed frames are ignored. */
export const handleEngineFrame = Effect.fn("AgentvilleBridge.handleEngineFrame")(function* (
  environmentId: string,
  actions: BridgeActions,
  data: unknown,
  reply: (message: BridgeClientMessage) => void,
) {
  const frame = decodeFrame(typeof data === "string" ? data : "");
  if (Option.isNone(frame)) return;
  const message = frame.value;
  if (message.type === "release.result") {
    return yield* Effect.logDebug(
      message.ok ? "Agentville release succeeded" : "Agentville release failed",
    );
  }
  if (message.type === "account.switched") {
    const threads = yield* actions.accountSwitched({
      at: message.at,
      ...(message.seq === undefined ? {} : { seq: message.seq }),
    });
    if (message.id !== undefined) reply({ type: "result", id: message.id, ok: true, threads });
    return;
  }
  const answer = (detail: string | undefined) =>
    reply({
      type: "result",
      id: message.id,
      ok: detail === undefined,
      ...(detail === undefined ? {} : { detail }),
    });
  if (message.environmentId !== environmentId || message.threadId === null) {
    return answer("Not a thread of this Agentville Code");
  }
  const threadId = ThreadId.make(message.threadId);
  const text = message.text ?? "";
  const run =
    message.type === "thread.deliver"
      ? text.trim() === ""
        ? Effect.succeed("Nothing to send")
        : actions.deliver(threadId, message.id, text)
      : message.type === "thread.stop"
        ? actions.stop(threadId, message.id)
        : actions.continue(threadId, message.id, text.trim() === "" ? "continue" : text);
  const detail = yield* run.pipe(
    Effect.timeoutOption(ANSWER_WITHIN),
    Effect.map((done) =>
      Option.isSome(done) ? done.value : "Agentville Code is still working on it",
    ),
    Effect.catchCause(() => Effect.succeed(REFUSED)),
  );
  answer(detail);
});

type Shell = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "projectId"
  | "status"
  | "activityRunStatus"
  | "lastErrorClass"
  | "latestRunId"
  | "archivedAt"
  | "deletedAt"
>;

/** A failed run stopped on a usage limit (reported to the engine as `limitStopAt`). */
export const limitStopped = (thread: {
  readonly status: Shell["status"];
  readonly lastErrorClass?: Shell["lastErrorClass"];
  readonly latestRunId?: Shell["latestRunId"] | undefined;
}) =>
  thread.status === "failed" &&
  thread.lastErrorClass === "usage_limit" &&
  thread.latestRunId != null;

const busy = (thread: Pick<Shell, "status" | "activityRunStatus">) =>
  (thread.activityRunStatus ?? null) !== null ||
  ["preparing", "queued", "starting", "running", "waiting"].includes(thread.status);

/** The services the live actions use; tests pass the same shapes. */
export interface ThreadOps<ReadError, SendError, DispatchError> {
  // `thread.stop` only: a "continue" is a plain message (see `resume`).
  readonly shell: (threadId: ThreadId) => Effect.Effect<Shell | null, ReadError>;
  readonly send: (input: {
    readonly thread: Shell;
    readonly commandId: CommandId;
    readonly messageId: MessageId;
    readonly text: string;
  }) => Effect.Effect<void, SendError>;
  readonly dispatch: (command: {
    readonly type: "thread.stop";
    readonly commandId: CommandId;
    readonly threadId: ThreadId;
    readonly reason: string;
  }) => Effect.Effect<void, DispatchError>;
}

/** The live services: send through T3's own send path, stop through `thread.stop`. */
export const liveThreadOps = (input: {
  readonly projections: Pick<ProjectionStoreV2Shape, "getThreadShell">;
  readonly threads: Pick<ThreadManagementServiceShape, "sendToThread" | "dispatch">;
}) =>
  ({
    shell: (threadId) => input.projections.getThreadShell(threadId),
    send: ({ thread, commandId, messageId, text }) =>
      input.threads
        .sendToThread({
          projectId: thread.projectId,
          commandId,
          threadId: thread.id,
          messageId,
          text,
          attachments: [],
          mode: "auto",
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.asVoid),
    dispatch: (command) => input.threads.dispatch(command).pipe(Effect.asVoid),
  }) satisfies ThreadOps<unknown, unknown, unknown>;

/** A failure is a refusal; its cause is never sent, since it could quote the message. */
const refuseOnFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.catchCause(() => Effect.succeed(REFUSED)));

/** Deliver, stop and continue on T3's own paths. Command ids come from the engine's request id. */
export function threadActions<ReadError, SendError, DispatchError>(
  ops: ThreadOps<ReadError, SendError, DispatchError>,
): Omit<BridgeActions, "accountSwitched"> {
  const usable = Effect.fn("AgentvilleBridge.usable")(function* (threadId: ThreadId) {
    const thread = yield* ops.shell(threadId);
    return thread === null || thread.deletedAt !== null
      ? "No such thread"
      : thread.archivedAt !== null
        ? "The thread is archived"
        : thread;
  });
  const deliver = Effect.fn("AgentvilleBridge.deliver")(function* (
    threadId: ThreadId,
    requestId: string,
    text: string,
  ) {
    const thread = yield* usable(threadId);
    if (typeof thread === "string") return thread;
    yield* ops.send({
      thread,
      commandId: CommandId.make(`agentville:deliver:${requestId}`),
      messageId: MessageId.make(`agentville:${requestId}`),
      text,
    });
    return undefined;
  });
  const stop = Effect.fn("AgentvilleBridge.stop")(function* (
    threadId: ThreadId,
    requestId: string,
  ) {
    const thread = yield* usable(threadId);
    if (typeof thread === "string") return thread;
    yield* ops.dispatch({
      type: "thread.stop",
      commandId: CommandId.make(`agentville:stop:${requestId}`),
      threadId,
      reason: "Stopped from Agentville",
    });
    return undefined;
  });
  // A running thread needs nothing; any other, one stopped on a usage limit included, gets the
  // text as a plain message. T3's own limit continuation is not used: it is armed for the reset of
  // the account that ran out, which is still ahead after a switch, so it would drop the request.
  const resume = Effect.fn("AgentvilleBridge.continue")(function* (
    threadId: ThreadId,
    requestId: string,
    text: string,
  ) {
    const thread = yield* usable(threadId);
    if (typeof thread === "string") return thread;
    if (busy(thread)) return undefined;
    return yield* deliver(threadId, requestId, text);
  });
  return {
    deliver: (threadId, requestId, text) => refuseOnFailure(deliver(threadId, requestId, text)),
    stop: (threadId, requestId) => refuseOnFailure(stop(threadId, requestId)),
    continue: (threadId, requestId, text) => refuseOnFailure(resume(threadId, requestId, text)),
  };
}

interface Candidate {
  readonly threadId: ThreadId;
  readonly providerSessionId: ProviderSessionId;
}

/**
 * The account-switch release (PLAN 1.7, DECISIONS 7). Every live session of a thread on a Claude
 * instance that uses the switched login is released unless busy, so its next turn spawns a process
 * on the new login. One kept busy is tried again every few seconds and released when its turn ends.
 */
export const makeSwitchRelease = Effect.fn("AgentvilleBridge.makeSwitchRelease")(function* (input: {
  readonly environmentId: string;
  readonly sessions: Pick<
    ProviderSessionManagerV2Shape,
    "isLive" | "releaseUnlessBusy" | "otherWorkingThreads"
  >;
  readonly projections: Pick<ProjectionStoreV2Shape, "getShellSnapshot" | "getThreadRecords">;
  /** Instances whose Claude login is the one the engine switches. */
  readonly onSwitchedLogin: Effect.Effect<ReadonlySet<ProviderInstanceId>>;
  /** Busy sessions waited on for RETRY_FOR_MS without their turn ending: the engine is told. */
  readonly onGaveUp: (threadIds: ReadonlyArray<ThreadId>) => Effect.Effect<void>;
  /** How long a busy session is waited on (tests shorten it). */
  readonly retryForMs?: number;
}) {
  const retryForMs = input.retryForMs ?? RETRY_FOR_MS;
  const scope = yield* Effect.scope;
  // Every session open now was opened after any change made before this point.
  const startedAt = yield* Clock.currentTimeMillis;
  // Sessions kept busy at a switch, and whether the retry loop runs: one Ref, so the loop never
  // stops while a session is being added.
  const state = yield* Ref.make({
    waiting: new Map<ProviderSessionId, Candidate & { readonly since: number }>(),
    retrying: false,
  });
  // The newest change handled. Frames are handled concurrently, so an older one can arrive after
  // a newer one, and the engine sends an unanswered one again on reconnect. `seq` orders them: the
  // engine keeps it on disk, so it grows across engine restarts. `at` is the fallback: an engine
  // whose record was lost starts `seq` again at 1, and an older engine sends none.
  const handled = yield* Ref.make({ at: startedAt, seq: Number.NEGATIVE_INFINITY });

  const candidates = Effect.gen(function* () {
    const instances = yield* input.onSwitchedLogin;
    if (instances.size === 0) return [];
    const snapshot = yield* input.projections.getShellSnapshot();
    const out = new Map<ProviderSessionId, Candidate>();
    for (const thread of snapshot.threads) {
      if (thread.deletedAt !== null) continue;
      const records = yield* input.projections
        .getThreadRecords(thread.id, ["providerThreads"])
        .pipe(Effect.orElseSucceed(() => ({ providerThreads: [] })));
      for (const providerThread of records.providerThreads) {
        const id = providerThread.providerSessionId;
        if (id == null || out.has(id) || !instances.has(providerThread.providerInstanceId))
          continue;
        if (yield* input.sessions.isLive(id))
          out.set(id, { threadId: thread.id, providerSessionId: id });
      }
    }
    return [...out.values()];
  });

  // As McpSignIn: background tasks, live requests and other threads' work outlive a turn, so any
  // of those, or a failed check, keeps the session for now.
  const unfinished = Effect.fn("AgentvilleBridge.unfinished")(
    function* (candidate: Candidate) {
      const others = yield* input.sessions.otherWorkingThreads({
        providerSessionId: candidate.providerSessionId,
        threadId: candidate.threadId,
      });
      if (others.length > 0) return true;
      const records = yield* input.projections.getThreadRecords(
        candidate.threadId,
        ["runtimeRequests", "providerThreads"],
        { runtimeRequestStatuses: ["pending"] },
      );
      return (
        records.runtimeRequests.some(
          (request) =>
            request.responseCapability.type === "live" &&
            request.responseCapability.providerSessionId === candidate.providerSessionId,
        ) ||
        records.providerThreads.some(
          (providerThread) =>
            providerThread.providerSessionId === candidate.providerSessionId &&
            (providerThread.pendingBackgroundTasks ?? []).length > 0,
        )
      );
    },
    Effect.orElseSucceed(() => true),
  );

  const release = (candidate: Candidate) =>
    input.sessions
      .releaseUnlessBusy({
        providerSessionId: candidate.providerSessionId,
        ownProviderThreadIds: [],
        throughRunOrdinal: 0,
        keepIf: unfinished(candidate),
        reason: "manual_shutdown",
        detail: RELEASE_DETAIL,
      })
      .pipe(Effect.orElseSucceed(() => false));

  /**
   * One pass over the sessions still waiting: released or gone ones leave the list; ones waited on
   * too long leave it too, and the engine is told they stay on the old login until they restart.
   */
  const retryNow = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const gaveUp: Array<ThreadId> = [];
    for (const [id, entry] of (yield* Ref.get(state)).waiting) {
      const expired = now - entry.since > retryForMs;
      const done = !(yield* input.sessions.isLive(id)) || (!expired && (yield* release(entry)));
      if (!done && !expired) continue;
      if (!done) gaveUp.push(entry.threadId);
      yield* Ref.update(state, (current) => {
        const next = new Map(current.waiting);
        next.delete(id);
        return { ...current, waiting: next };
      });
    }
    if (gaveUp.length > 0) yield* input.onGaveUp(gaveUp);
  });

  const retryLoop = Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(RETRY_EVERY);
      yield* retryNow;
      const stop = yield* Ref.modify(state, (current) =>
        current.waiting.size === 0
          ? ([true, { ...current, retrying: false }] as const)
          : ([false, current] as const),
      );
      if (stop) return;
    }
  });

  const wait = (candidate: Candidate, since: number) =>
    Ref.modify(
      state,
      (current) =>
        [
          !current.retrying,
          {
            waiting: new Map(current.waiting).set(candidate.providerSessionId, {
              ...candidate,
              since,
            }),
            retrying: true,
          },
        ] as const,
    ).pipe(
      Effect.flatMap((start) => (start ? retryLoop.pipe(Effect.forkIn(scope)) : Effect.void)),
      Effect.asVoid,
    );

  const accountSwitched = Effect.fn("AgentvilleBridge.accountSwitched")(function* (change: {
    readonly at: number;
    readonly seq?: number;
  }) {
    const seq = change.seq ?? Number.NEGATIVE_INFINITY;
    // From before this server started: every session open now is newer.
    const fresh =
      change.at >= startedAt &&
      (yield* Ref.modify(handled, (last) =>
        seq > last.seq || change.at > last.at
          ? ([true, { at: Math.max(change.at, last.at), seq }] as const)
          : ([false, last] as const),
      ));
    // Handled already, or older than this server's sessions: nothing on the old login is left.
    if (!fresh) return [];
    const list = yield* candidates.pipe(Effect.orElseSucceed((): ReadonlyArray<Candidate> => []));
    const fibers = yield* Effect.forEach(list, (candidate) =>
      release(candidate).pipe(Effect.forkIn(scope)),
    );
    const now = yield* Clock.currentTimeMillis;
    // All at once, within one budget. A release still running then goes on by itself; it counts as
    // waiting, and the retry loop sees it gone.
    const results = yield* Effect.forEach(
      fibers,
      (fiber) => Fiber.join(fiber).pipe(Effect.timeoutOption(RELEASE_REPORT_WITHIN)),
      { concurrency: "unbounded" },
    );
    const outcomes: Array<BridgeSwitchOutcome> = [];
    for (const [index, result] of results.entries()) {
      const candidate = list[index]!;
      const released = Option.isSome(result) && result.value;
      outcomes.push({
        environmentId: input.environmentId,
        threadId: candidate.threadId,
        outcome: released ? "released" : "waiting",
      });
      if (!released) yield* wait(candidate, now);
    }
    return outcomes;
  });

  return {
    accountSwitched,
    retryNow,
    waiting: Ref.get(state).pipe(Effect.map((current) => current.waiting.size)),
  };
});
