// Mostly the counters in the agents snapshot; the page reads the messages themselves.
import * as Schema from "effect/Schema";

/** An outgoing message that waits for the owner. Fields not named here pass through unchanged. */
export const GatewayOutboxItem = Schema.StructWithRest(
  Schema.Struct({
    /** The owner's pointer is over the pop-up, so the countdown stands still. Older engines leave it out. */
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export type GatewayOutboxItem = typeof GatewayOutboxItem.Type;

export const GatewaySummary = Schema.Struct({
  configured: Schema.Boolean,
  name: Schema.String,
  unread: Schema.Number,
  pending: Schema.Number,
  awaiting: Schema.Array(Schema.Unknown),
  outbox: Schema.Array(GatewayOutboxItem),
  recent: Schema.Array(Schema.Unknown),
  agents: Schema.Array(Schema.Unknown),
});
export type GatewaySummary = typeof GatewaySummary.Type;

/** Every outgoing message of the last weeks, also those that no longer wait (`gateway/outbox`). */
export const GatewayOutbox = Schema.Struct({
  items: Schema.Array(Schema.Struct({ id: Schema.String, status: Schema.String })),
});
export type GatewayOutbox = typeof GatewayOutbox.Type;
