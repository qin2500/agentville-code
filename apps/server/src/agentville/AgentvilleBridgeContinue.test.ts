/**
 * F17 against the real Orchestrator: after an account switch, a thread stopped on the old
 * account's usage limit gets the engine's "continue" as a plain message, and a new turn starts.
 * T3's own limit continuation would not do it: it is armed for the old account's reset, still
 * ahead after a switch, and drops the request.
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
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { ClaudeProviderCapabilities } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { limitStopped, liveThreadOps, threadActions } from "./AgentvilleBridgeCommands.ts";

const driver = ProviderDriverKind.make("claudeAgent");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "claude-test" };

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
    const layer = McpToolkitSupport.makeMcpTestBaseLayer({
      prefix: "agentville-bridge-continue-",
      name: "agentville-bridge-continue",
      adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
      // T3's own recovery armed for the reset, as for any limit stop.
      settings: { autoResumeLimitedThreads: true },
    });

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const threadId = ThreadId.make("thread:agentville-continue");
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
      const userMessages = orchestrator
        .getThreadProjection(threadId)
        .pipe(
          Effect.map((projection) =>
            projection.messages.flatMap((message) =>
              message.role === "user" ? [message.text] : [],
            ),
          ),
        );

      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create"),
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
      const firstRunning = yield* turnRunning();
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("start"),
        threadId,
        messageId: MessageId.make("message:start"),
        text: "Build the thing",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(firstRunning);
      const first = turns[0]!;
      const providerTurn = (yield* orchestrator.getThreadProjection(threadId)).providerTurns[0]!;

      // The old account runs out; its reset is an hour away.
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
      const shell = yield* projections.getThreadShell(threadId);
      assert.isTrue(shell !== null && limitStopped(shell), "stopped on the usage limit");

      // What the fork did before: T3's limit continuation without the recovery request. Dropped.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("old-continue"),
        threadId,
        messageId: MessageId.make("message:old-continue"),
        usageLimitContinuationOfRunId: shell!.latestRunId!,
        text: "Continue where you left off.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "server",
      });
      yield* worker.drain();
      assert.deepStrictEqual(yield* userMessages, ["Build the thing"]);
      assert.lengthOf(turns, 1);

      // The engine's "continue" through the live path: a plain message, and the thread runs again.
      const actions = threadActions(liveThreadOps({ projections, threads }));
      const resumed = yield* turnRunning();
      assert.strictEqual(yield* actions.continue(threadId, "req-1", "continue"), undefined);
      yield* worker.drain();
      yield* Fiber.join(resumed);
      assert.deepStrictEqual(yield* userMessages, ["Build the thing", "continue"]);
      assert.lengthOf(turns, 2);
    }).pipe(Effect.scoped, Effect.provide(layer));
  }),
);
