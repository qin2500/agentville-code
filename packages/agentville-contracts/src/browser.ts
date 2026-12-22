// Stub: only what the agents snapshot carries. Extended by the work package that owns the browser panel.
import * as Schema from "effect/Schema";

export const AgentBrowser = Schema.Struct({
  id: Schema.String,
  pid: Schema.Number,
  port: Schema.Number,
  headless: Schema.Boolean,
  agentId: Schema.String,
  agentName: Schema.String,
  tabs: Schema.Array(
    Schema.Struct({ targetId: Schema.String, title: Schema.String, url: Schema.String }),
  ),
});
export type AgentBrowser = typeof AgentBrowser.Type;

export const BrowserOpenRequest = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  agentName: Schema.NullOr(Schema.String),
  at: Schema.Number,
});
export type BrowserOpenRequest = typeof BrowserOpenRequest.Type;
