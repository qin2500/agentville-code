// Stub: only what the agents snapshot carries. Extended by the work package that owns Fleet.
import * as Schema from "effect/Schema";

const fleetAction = {
  kind: Schema.String,
  at: Schema.Number,
  ids: Schema.Array(Schema.String),
};

export const FleetSummary = Schema.Struct({
  mode: Schema.String,
  /** Why fleet sends can't run here; `""` when they can. */
  blocked: Schema.String,
  last: Schema.NullOr(Schema.Struct(fleetAction)),
  pending: Schema.NullOr(Schema.Struct({ ...fleetAction, rebootDetected: Schema.Boolean })),
  /** What an earlier boot lost, or null. */
  restore: Schema.NullOr(
    Schema.Struct({
      lost: Schema.Number,
      sessions: Schema.Number,
      at: Schema.NullOr(Schema.Number),
      boot: Schema.Number,
      dismissed: Schema.Boolean,
    }),
  ),
});
export type FleetSummary = typeof FleetSummary.Type;
