/**
 * F17 on the real Orchestrator: after a switch, a usage-limit stop resumes on the engine's plain
 * "continue" (T3's limit continuation, armed for the old reset, drops it), and once that reset
 * passes T3's recovery adds no second turn (a control thread shows the sweep runs).
 */
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { ClaudeProviderCapabilities } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as UsageLimitRecoveryWorker from "../orchestration-v2/UsageLimitRecoveryWorker.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { limitStopped, liveThreadOps, threadActions } from "./AgentvilleBridgeCommands.ts";

const driver = ProviderDriverKind.make("claudeAgent");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "claude-test" };
const T3_CONTINUE = "Continue where you left off.";

it.effect("[parity:F17] a usage-limit stop resumes on a plain message after a switch", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("agentville-bridge-continue");
    const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
    const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
      instanceId,
      driver,
      model: modelSelection.model,
      cwd,
      capabilities: ClaudeProviderCapabilities,
      turns,
    });
    const base = McpToolkitSupport.makeMcpTestBaseLayer({
      prefix: "agentville-bridge-continue-",
      name: "agentville-bridge-continue",
      adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
      // T3's own recovery armed for the reset, as for any limit stop.
      settings: { autoResumeLimitedThreads: true },
    });
    // T3's recovery sweep, run by hand instead of on its schedule.
    const sweeps = new Map<string, Effect.Effect<void>>();
    const layer = UsageLimitRecoveryWorker.layer.pipe(
      Layer.provide(
        Layer.succeed(Scheduler.Scheduler, {
          register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
            Effect.gen(function* () {
              const context = yield* Effect.context<R>();
              sweeps.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
            }),
        }),
      ),
      Layer.provideMerge(base),
    );

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      // Read the cursor before forking, so an event committed in between is not missed.
      const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
        eventSink
          .latestSequence()
          .pipe(
            Effect.flatMap((afterSequence) =>
              orchestrator
                .streamDomainEventsFrom(afterSequence)
                .pipe(Stream.filter(predicate), Stream.take(1), Stream.runDrain, Effect.forkScoped),
            ),
          );
      const turnRunning = () =>
        watch(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
      const userMessages = (threadId: ThreadId) =>
        orchestrator
          .getThreadProjection(threadId)
          .pipe(
            Effect.map((projection) =>
              projection.messages.flatMap((message) =>
                message.role === "user" ? [message.text] : [],
              ),
            ),
          );
      const turnsOf = (threadId: ThreadId) =>
        turns.filter((entry) => entry.turn.threadId === threadId);
      const sweep = Effect.andThen(
        Effect.suspend(() => sweeps.get("usage-limit-recovery")!),
        worker.drain(),
      );

      /** A thread whose first turn stops on the usage limit, with its reset an hour away. */
      const limited = Effect.fn("limited")(function* (threadId: ThreadId) {
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create:${threadId}`),
          threadId,
          projectId: ProjectId.make("project:agentville-continue"),
          title: "Limited",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        const running = yield* turnRunning();
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`start:${threadId}`),
          threadId,
          messageId: MessageId.make(`message:start:${threadId}`),
          text: "Build the thing",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(running);
        const first = turnsOf(threadId)[0]!;
        const providerTurn = (yield* orchestrator.getThreadProjection(threadId)).providerTurns[0]!;
        const now = yield* DateTime.now;
        const failed = yield* watch(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === first.turn.runId &&
            event.payload.status === "failed",
        );
        yield* Effect.forEach(
          [
            {
              type: "provider_turn.updated",
              driver,
              providerTurn: { ...providerTurn, status: "failed", completedAt: now },
            },
            {
              type: "turn.terminal",
              driver,
              providerThreadId: providerTurn.providerThreadId,
              providerTurnId: providerTurn.id,
              runOrdinal: first.turn.runOrdinal,
              failureItemOrdinal: 1,
              status: "failed",
              failure: {
                class: "usage_limit",
                message: "Claude usage limit reached.",
                code: null,
                retryable: null,
                resetAt: DateTime.formatIso(DateTime.add(now, { hours: 1 })),
              },
              threadDisposition: "reusable",
            },
          ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
          (event) => Queue.offer(first.events, event),
          { discard: true },
        );
        yield* Fiber.join(failed);
        yield* worker.drain();
        // T3 arms its own recovery for the reset.
        yield* sweep;
        const shell = yield* projections.getThreadShell(threadId);
        assert.isTrue(shell !== null && limitStopped(shell), "stopped on the usage limit");
        return shell!;
      });

      const threadId = ThreadId.make("thread:agentville-continue");
      const control = ThreadId.make("thread:agentville-control");
      const shell = yield* limited(threadId);
      yield* limited(control);

      // What the fork did before: T3's limit continuation without the recovery request. Dropped.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("old-continue"),
        threadId,
        messageId: MessageId.make("message:old-continue"),
        usageLimitContinuationOfRunId: shell.latestRunId!,
        text: T3_CONTINUE,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "server",
      });
      yield* worker.drain();
      assert.deepStrictEqual(yield* userMessages(threadId), ["Build the thing"]);
      assert.lengthOf(turnsOf(threadId), 1);

      // The engine's "continue" through the live path: a plain message, and the thread runs again.
      const actions = threadActions(liveThreadOps({ projections, threads }));
      const resumed = yield* turnRunning();
      assert.strictEqual(yield* actions.continue(threadId, "req-1", "continue"), undefined);
      yield* worker.drain();
      yield* Fiber.join(resumed);
      assert.deepStrictEqual(yield* userMessages(threadId), ["Build the thing", "continue"]);
      assert.lengthOf(turnsOf(threadId), 2);

      // The resumed turn ends normally.
      const second = turnsOf(threadId)[1]!;
      const secondTurn = (yield* orchestrator.getThreadProjection(threadId)).providerTurns.at(-1)!;
      const completed = yield* watch(
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === second.turn.runId &&
          event.payload.status === "completed",
      );
      const doneAt = yield* DateTime.now;
      yield* Effect.forEach(
        [
          {
            type: "provider_turn.updated",
            driver,
            providerTurn: { ...secondTurn, status: "completed", completedAt: doneAt },
          },
          {
            type: "turn.terminal",
            driver,
            providerThreadId: secondTurn.providerThreadId,
            providerTurnId: secondTurn.id,
            runOrdinal: second.turn.runOrdinal,
            status: "completed",
            failure: null,
            threadDisposition: "reusable",
          },
        ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
        (event) => Queue.offer(second.events, event),
        { discard: true },
      );
      yield* Fiber.join(completed);
      yield* worker.drain();

      // The old account's reset passes and T3's recovery sweeps: the control thread, which nobody
      // continued, resumes; the thread already resumed gets no second turn.
      yield* TestClock.adjust("2 hours");
      yield* sweep;
      yield* sweep;
      assert.deepStrictEqual(yield* userMessages(control), ["Build the thing", T3_CONTINUE]);
      assert.lengthOf(turnsOf(control), 2);
      assert.deepStrictEqual(yield* userMessages(threadId), ["Build the thing", "continue"]);
      assert.lengthOf(turnsOf(threadId), 2);
    }).pipe(Effect.scoped, Effect.provide(layer));
  }),
);
