/**
 * Frames on the engine's bridge WebSocket. Source of truth: `server/t3-bridge.mjs` in the
 * Agentville repository. JSON text frames; the peer authenticates with the bridge token.
 *
 * Thread facts are metadata only, never conversation text. The engine drops any other field.
 */
import * as Schema from "effect/Schema";

export const ENGINE_BRIDGE_PATH = "/api/t3/bridge";
/** A 0600 file beside the engine lock. */
export const ENGINE_BRIDGE_TOKEN_FILE = "engine-bridge.token";

export const BridgeThread = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
  /** The provider's native session id; the engine records it as owned. */
  providerThreadId: Schema.NullOr(Schema.String),
  /** `claude`, `codex` or `gemini` get provider-specific handling. */
  provider: Schema.NullOr(Schema.String),
  providerInstance: Schema.NullOr(Schema.String),
  /** The engine keeps at most 120 characters on one line. */
  title: Schema.String,
  /** Absolute path, or null. */
  projectPath: Schema.NullOr(Schema.String),
  parentThreadId: Schema.NullOr(Schema.String),
  runStatus: Schema.Literals(["running", "idle", "error"]),
  needsYou: Schema.NullOr(Schema.Literals(["approval", "question"])),
  settled: Schema.Boolean,
  updatedAt: Schema.Number,
  /** When the thread stopped on a usage limit (epoch ms), or 0. Such a thread gets `thread.continue` after a switch. */
  limitStopAt: Schema.Number,
});
export type BridgeThread = typeof BridgeThread.Type;

// Agentville Code -> engine

/** The full list for an environment. */
export const BridgeThreadsReplace = Schema.Struct({
  type: Schema.Literal("threads.replace"),
  environmentId: Schema.optionalKey(Schema.String),
  threads: Schema.Array(BridgeThread),
});

export const BridgeThreadsPatch = Schema.Struct({
  type: Schema.Literal("threads.patch"),
  environmentId: Schema.optionalKey(Schema.String),
  upsert: Schema.Array(BridgeThread),
  /** A bare thread id uses the frame's `environmentId`. */
  remove: Schema.Array(
    Schema.Union([
      Schema.String,
      Schema.Struct({ environmentId: Schema.String, threadId: Schema.String }),
    ]),
  ),
});

/** What an account switch did to one Claude session: released now, or at its turn end. */
export const BridgeSwitchOutcome = Schema.Struct({
  environmentId: Schema.optionalKey(Schema.String),
  threadId: Schema.String,
  outcome: Schema.Literals(["released", "waiting"]),
});
export type BridgeSwitchOutcome = typeof BridgeSwitchOutcome.Type;

/**
 * The answer to a `thread.deliver`, `thread.stop` or `thread.continue` request, or to an
 * `account.switched` with an `id` (then `threads` is the switch report).
 */
export const BridgeResult = Schema.Struct({
  type: Schema.Literal("result"),
  id: Schema.String,
  ok: Schema.Boolean,
  detail: Schema.optionalKey(Schema.String),
  threads: Schema.optionalKey(Schema.Array(BridgeSwitchOutcome)),
});

/** Give a session back, named by `providerThreadId` or by `environmentId` + `threadId`. */
export const BridgeThreadRelease = Schema.Struct({
  type: Schema.Literal("thread.release"),
  id: Schema.optionalKey(Schema.String),
  providerThreadId: Schema.optionalKey(Schema.String),
  environmentId: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(Schema.String),
});

/**
 * Sessions kept busy at a switch whose turn never ended within the fork's wait: they move to the
 * new login only when their session restarts.
 */
export const BridgeSwitchGaveUp = Schema.Struct({
  type: Schema.Literal("switch.gaveUp"),
  environmentId: Schema.String,
  threadIds: Schema.Array(Schema.String),
});

export const BridgeClientMessage = Schema.Union([
  BridgeThreadsReplace,
  BridgeThreadsPatch,
  BridgeResult,
  BridgeThreadRelease,
  BridgeSwitchGaveUp,
]);
export type BridgeClientMessage = typeof BridgeClientMessage.Type;

// Engine -> Agentville Code

/**
 * The default Claude login changed. With an `id`, answer with a `result` carrying the switch
 * report. `seq` grows with each change; an unanswered change is sent again on reconnect.
 */
export const BridgeAccountSwitched = Schema.Struct({
  type: Schema.Literal("account.switched"),
  id: Schema.optionalKey(Schema.String),
  seq: Schema.optionalKey(Schema.Number),
  at: Schema.Number,
  profile: Schema.NullOr(Schema.String),
  reason: Schema.String,
});

/** Act on a thread; answer with a `result` carrying the same `id` within 15 seconds. */
export const BridgeThreadRequest = Schema.Struct({
  type: Schema.Literals(["thread.deliver", "thread.stop", "thread.continue"]),
  id: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(Schema.String),
  providerThreadId: Schema.NullOr(Schema.String),
  text: Schema.optionalKey(Schema.String),
});

export const BridgeReleaseResult = Schema.Struct({
  type: Schema.Literal("release.result"),
  id: Schema.NullOr(Schema.String),
  ok: Schema.Boolean,
  providerThreadId: Schema.NullOr(Schema.String),
  detail: Schema.optionalKey(Schema.String),
});

export const BridgeEngineMessage = Schema.Union([
  BridgeAccountSwitched,
  BridgeThreadRequest,
  BridgeReleaseResult,
]);
export type BridgeEngineMessage = typeof BridgeEngineMessage.Type;

export const BridgeMessage = Schema.Union([BridgeClientMessage, BridgeEngineMessage]);
export type BridgeMessage = typeof BridgeMessage.Type;
