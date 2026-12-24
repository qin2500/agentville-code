// Stub: only what the agents snapshot carries. Extended by the work package that owns notifications.
import * as Schema from "effect/Schema";

/** A notice an agent pushed for the user. */
export const AgentNotice = Schema.Struct({
  message: Schema.String,
  title: Schema.optionalKey(Schema.NullOr(Schema.String)),
  at: Schema.Number,
  count: Schema.Number,
});
export type AgentNotice = typeof AgentNotice.Type;

/** The Account button's notice: everything the engine has to say about accounts, as one. */
export const AccountNotice = Schema.Struct({
  ...AgentNotice.fields,
  /** What opening the menu clears. An engine that sends none has only the free reset's notice. */
  ids: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type AccountNotice = typeof AccountNotice.Type;

/** What the user did with an agent's open loop, keyed by agent id in the snapshot. */
export const LoopState = Schema.Struct({
  seenAt: Schema.optionalKey(Schema.Number),
  doneAt: Schema.optionalKey(Schema.Number),
  snoozeUntil: Schema.optionalKey(Schema.Number),
});
export type LoopState = typeof LoopState.Type;
