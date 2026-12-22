// Stub: only the links on an agent record. Extended by the work package that owns handoffs.
import * as Schema from "effect/Schema";

export const AgentHandoff = Schema.Struct({
  id: Schema.String,
  state: Schema.String,
  toProvider: Schema.String,
  toAgentId: Schema.NullOr(Schema.String),
  at: Schema.Number,
});
export type AgentHandoff = typeof AgentHandoff.Type;

export const AgentHandedOffFrom = Schema.Struct({
  id: Schema.String,
  fromProvider: Schema.String,
  fromAgentId: Schema.NullOr(Schema.String),
});
export type AgentHandedOffFrom = typeof AgentHandedOffFrom.Type;
