/**
 * `GET /api/agents`. Source of truth: `server/classify.mjs` (the agent records) and
 * `server/serve.mjs` (the snapshot around them) in the Agentville repository.
 *
 * Unknown fields are ignored. Values the engine may extend (harness, kind, provider, reasons)
 * stay open strings, so a newer engine never fails the whole snapshot.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AgentBrowser, BrowserOpenRequest } from "./browser.ts";
import { FleetSummary } from "./fleet.ts";
import { GatewaySummary } from "./gateway.ts";
import { AgentHandedOffFrom, AgentHandoff } from "./handoffs.ts";
import { AgentNotice, LoopState } from "./notify.ts";
import { OpenTarget, TerminalSummary } from "./terminals.ts";

export const AgentBucket = Schema.Literals(["building", "stalled", "waiting", "resting"]);
export type AgentBucket = typeof AgentBucket.Type;

export const AgentRole = Schema.Literals(["boss", "lead", "sub", "solo"]);
export type AgentRole = typeof AgentRole.Type;

export const AgentSeverity = Schema.Literals(["error", "attention"]);
export type AgentSeverity = typeof AgentSeverity.Type;

/** An unknown bucket from a newer engine reads as `resting`, which asks nothing of the user. */
const LenientBucket = AgentBucket.pipe(
  Schema.catchDecoding(() => Effect.succeedSome("resting" as const)),
);
const LenientRole = AgentRole.pipe(Schema.catchDecoding(() => Effect.succeedSome("solo" as const)));
const LenientSeverity = Schema.NullOr(AgentSeverity).pipe(
  Schema.catchDecoding(() => Effect.succeedSome(null)),
);

export const PullRequestChecks = Schema.Struct({
  passed: Schema.Number,
  failed: Schema.Number,
  pending: Schema.Number,
});
export type PullRequestChecks = typeof PullRequestChecks.Type;

export const AgentPullRequest = Schema.Struct({
  id: Schema.String,
  href: Schema.String,
  state: Schema.optionalKey(Schema.String),
  checks: Schema.optionalKey(PullRequestChecks),
  review: Schema.optionalKey(Schema.NullOr(Schema.String)),
  size: Schema.optionalKey(
    Schema.Struct({
      additions: Schema.Number,
      deletions: Schema.Number,
      files: Schema.Number,
    }),
  ),
});
export type AgentPullRequest = typeof AgentPullRequest.Type;

/** A sub-agent the API terminated. */
export const AgentLimitStop = Schema.Struct({
  at: Schema.Number,
  resetsAt: Schema.NullOr(Schema.Number),
  kind: Schema.String,
});
export type AgentLimitStop = typeof AgentLimitStop.Type;

/** On a parent: its children the API terminated. */
export const AgentSubsStopped = Schema.Struct({
  count: Schema.Number,
  limit: Schema.Number,
  resetsAt: Schema.NullOr(Schema.Number),
});
export type AgentSubsStopped = typeof AgentSubsStopped.Type;

export const AgentOverrides = Schema.Struct({
  role: Schema.optionalKey(Schema.String),
  parentId: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  hidden: Schema.optionalKey(Schema.Boolean),
  important: Schema.optionalKey(Schema.Boolean),
  color: Schema.optionalKey(Schema.String),
});
export type AgentOverrides = typeof AgentOverrides.Type;

/** The Agentville Code thread that owns an agent's session. */
export const AgentThreadRef = Schema.Struct({
  environmentId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  threadId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type AgentThreadRef = typeof AgentThreadRef.Type;

export const Agent = Schema.Struct({
  id: Schema.String,
  /** `claude-code`, `codex`, `gemini-cli`, or `t3` for a thread no engine scan sees. */
  harness: Schema.String,
  provider: Schema.String,
  /** `session`, `job`, `thread`, `subagent` or `teammate`. */
  kind: Schema.String,
  jobId: Schema.NullOr(Schema.String),
  /** Background jobs only; `""` is the default mode. */
  permissionMode: Schema.optionalKey(Schema.String),
  name: Schema.String,
  safeName: Schema.String,
  shortName: Schema.String,
  title: Schema.String,
  project: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  role: LenientRole,
  roleSource: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  childIds: Schema.Array(Schema.String),
  bucket: LenientBucket,
  reason: Schema.String,
  reasonSource: Schema.String,
  severity: LenientSeverity,
  /** Stalled on a dialog that needs a click: `permission`, `question`, `plan` or `dialog`. */
  prompt: Schema.NullOr(Schema.String),
  limitStop: Schema.NullOr(AgentLimitStop),
  subsStopped: Schema.NullOr(AgentSubsStopped),
  since: Schema.Number,
  lastActivityAt: Schema.Number,
  sizeBytes: Schema.Number,
  color: Schema.NullOr(Schema.String),
  live: Schema.Boolean,
  prs: Schema.Array(AgentPullRequest),
  ask: Schema.NullOr(Schema.Struct({ needs: Schema.String, suggestedReply: Schema.String })),
  resume: Schema.NullOr(Schema.String),
  reopened: Schema.NullOr(Schema.String),
  neverStarted: Schema.Boolean,
  replacedBy: Schema.NullOr(Schema.String),
  olderCopies: Schema.Number,
  hidden: Schema.Boolean,
  important: Schema.Boolean,
  overrides: Schema.NullOr(AgentOverrides),
  handoff: Schema.NullOr(AgentHandoff),
  handedOffFrom: Schema.NullOr(AgentHandedOffFrom),
  startedBy: Schema.NullOr(Schema.String),
  notice: Schema.optionalKey(Schema.NullOr(AgentNotice)),
  /** Why the agent can't be messaged; `""` when it can. */
  messageWhy: Schema.optionalKey(Schema.String),
  /** The session the engine itself runs in. */
  self: Schema.optionalKey(Schema.Boolean),
  changes: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({ added: Schema.Number, removed: Schema.Number, files: Schema.Number }),
    ),
  ),
  /** Gemini agents only. */
  model: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** `t3` when an Agentville Code thread owns the session. */
  owner: Schema.optionalKey(Schema.String),
  t3: Schema.optionalKey(Schema.NullOr(AgentThreadRef)),
});
export type Agent = typeof Agent.Type;

export const AgentCounts = Schema.Struct({
  building: Schema.Number,
  stalled: Schema.Number,
  waiting: Schema.Number,
  resting: Schema.Number,
  errors: Schema.Number,
  prompts: Schema.Number,
  continuable: Schema.Number,
});
export type AgentCounts = typeof AgentCounts.Type;

export const ProjectSummary = Schema.Struct({
  name: Schema.String,
  prs: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      href: Schema.String,
      firstSeenAt: Schema.Number,
      agentIds: Schema.Array(Schema.String),
      live: Schema.Boolean,
    }),
  ),
  agentsEver: Schema.Number,
  transcriptBytes: Schema.Number,
  firstSeenAt: Schema.Number,
});
export type ProjectSummary = typeof ProjectSummary.Type;

const dockShip = {
  href: Schema.String,
  id: Schema.NullOr(Schema.String),
  repo: Schema.NullOr(Schema.String),
  agentId: Schema.NullOr(Schema.String),
  agentName: Schema.NullOr(Schema.String),
};

/** Open and recently merged pull requests, shown as ships in the harbour. */
export const DockSummary = Schema.Struct({
  loading: Schema.Array(
    Schema.Struct({
      ...dockShip,
      state: Schema.String,
      checks: PullRequestChecks,
      review: Schema.NullOr(Schema.String),
      since: Schema.Number,
      size: AgentPullRequest.fields.size,
    }),
  ),
  sailed: Schema.Array(Schema.Struct({ ...dockShip, at: Schema.Number })),
  total: Schema.Number,
  level: Schema.Number,
});
export type DockSummary = typeof DockSummary.Type;

/** A project whose start-up instruction files are over Claude Code's limits. */
export const InstructionSize = Schema.Struct({
  files: Schema.Array(Schema.Unknown),
  totalBytes: Schema.Number,
  approxTokens: Schema.Number,
  over: Schema.Boolean,
});
export type InstructionSize = typeof InstructionSize.Type;

export const AgentsSnapshot = Schema.Struct({
  serverTime: Schema.Number,
  build: Schema.optionalKey(Schema.NullOr(Schema.String)),
  counts: AgentCounts,
  agents: Schema.Array(Agent),
  /** Which providers were scanned. */
  sources: Schema.Record(Schema.String, Schema.Boolean),
  warnings: Schema.Array(Schema.String),
  fleet: Schema.optionalKey(FleetSummary),
  open: Schema.optionalKey(OpenTarget),
  projects: Schema.optionalKey(Schema.Array(ProjectSummary)),
  instructions: Schema.optionalKey(Schema.Record(Schema.String, InstructionSize)),
  dock: Schema.optionalKey(DockSummary),
  loops: Schema.optionalKey(Schema.Record(Schema.String, LoopState)),
  helper: Schema.optionalKey(Schema.Struct({ enabled: Schema.Boolean })),
  gateway: Schema.optionalKey(Schema.NullOr(GatewaySummary)),
  browsers: Schema.optionalKey(Schema.Array(AgentBrowser)),
  browserOpen: Schema.optionalKey(Schema.Array(BrowserOpenRequest)),
  /** A free limit reset about to end unused, kept under `ACCOUNT_NOTICE_ID` until it is cleared. */
  accountNotice: Schema.optionalKey(Schema.NullOr(AgentNotice)),
  term: Schema.optionalKey(TerminalSummary),
});
export type AgentsSnapshot = typeof AgentsSnapshot.Type;
