// Stub: only the counters in the agents snapshot. Extended by the work package that owns the gateway.
import * as Schema from "effect/Schema";

export const GatewaySummary = Schema.Struct({
  configured: Schema.Boolean,
  name: Schema.String,
  unread: Schema.Number,
  pending: Schema.Number,
  awaiting: Schema.Array(Schema.Unknown),
  outbox: Schema.Array(Schema.Unknown),
  recent: Schema.Array(Schema.Unknown),
  agents: Schema.Array(Schema.Unknown),
});
export type GatewaySummary = typeof GatewaySummary.Type;
