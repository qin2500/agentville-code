/**
 * `GET /api/engine`: who is serving the engine port. Source of truth: the engine's
 * `server/engine.mjs` in the Agentville repository.
 */
import * as Schema from "effect/Schema";

/** Bumped by the engine when `/api/engine` or the bridge protocol changes incompatibly. */
export const ENGINE_API_VERSION = 1;

export const EngineBridgeStatus = Schema.Struct({
  enabled: Schema.Boolean,
  connected: Schema.Boolean,
  threads: Schema.Number,
  owned: Schema.Number,
});
export type EngineBridgeStatus = typeof EngineBridgeStatus.Type;

/** While `ok` is false the engine can't read its owner list and refuses every session action. */
export const EngineOwnersStatus = Schema.Struct({
  ok: Schema.Boolean,
  sessions: Schema.optionalKey(Schema.Number),
  error: Schema.optionalKey(Schema.String),
  file: Schema.optionalKey(Schema.String),
});
export type EngineOwnersStatus = typeof EngineOwnersStatus.Type;

/** Why an engine in state `refused` did not start: `locked`, `port-in-use` or `newer-data`. */
export const EngineRefusal = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  holder: Schema.optionalKey(Schema.Unknown),
});
export type EngineRefusal = typeof EngineRefusal.Type;

export const EngineInfo = Schema.Struct({
  engine: Schema.Literal("agentville"),
  state: Schema.Literals(["running", "refused"]),
  version: Schema.String,
  /** Compare with `ENGINE_API_VERSION`; decoding accepts any number so a mismatch can be reported. */
  apiVersion: Schema.Number,
  owner: Schema.String,
  pid: Schema.Number,
  port: Schema.NullOr(Schema.Number),
  startedAt: Schema.Number,
  features: Schema.Array(Schema.String),
  bridge: Schema.optionalKey(EngineBridgeStatus),
  owners: Schema.optionalKey(EngineOwnersStatus),
  refusal: Schema.optionalKey(EngineRefusal),
});
export type EngineInfo = typeof EngineInfo.Type;

/** What has the engine's port when no engine answers there; `name` and `pid` as far as known. */
export const EnginePortHolder = Schema.Struct({
  port: Schema.Number,
  name: Schema.NullOr(Schema.String),
  pid: Schema.NullOr(Schema.Number),
});
export type EnginePortHolder = typeof EnginePortHolder.Type;

/** `GET /api/agentville/_status`, served by the Agentville Code server rather than the engine. */
export const EngineStatus = Schema.Struct({
  engine: Schema.NullOr(EngineInfo),
  health: Schema.Literals(["ok", "refused", "down"]),
  /** Only without an `engine`: always while `refused`, and while `down` if something listens. */
  portHolder: Schema.optionalKey(EnginePortHolder),
});
export type EngineStatus = typeof EngineStatus.Type;
