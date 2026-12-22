// Stub: only what the agents snapshot carries. Extended by the work package that owns terminals.
import * as Schema from "effect/Schema";

/** The terminal app "Open" would use; null hides the button. */
export const OpenTarget = Schema.Struct({ terminal: Schema.NullOr(Schema.String) });
export type OpenTarget = typeof OpenTarget.Type;

export const TerminalSummary = Schema.Struct({
  available: Schema.Boolean,
  /** Agent ids with a built-in terminal running. */
  running: Schema.Array(Schema.String),
  plain: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.String,
      title: Schema.String,
      cwd: Schema.NullOr(Schema.String),
      agentId: Schema.NullOr(Schema.String),
    }),
  ),
});
export type TerminalSummary = typeof TerminalSummary.Type;
