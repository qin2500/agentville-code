import type { Agent, AgentsState } from "@t3tools/agentville-client";
import { mSource, msg, part, plural, type Msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import type { NoticeOpen } from "../notify/notice";

export type AgentsSnapshot = NonNullable<AgentsState["snapshot"]>;
export type AgentChanges = NonNullable<NonNullable<Agent["changes"]>>;
export type InstructionMap = NonNullable<AgentsSnapshot["instructions"]>;
export type InstructionSize = InstructionMap[string];

export type Bucket = "stalled" | "waiting" | "building" | "resting";
export type BucketFilter = Bucket | "error" | "prompt";

export const BUCKET_RANK: Readonly<Record<Bucket, number>> = {
  stalled: 0,
  waiting: 1,
  building: 2,
  resting: 3,
};

export const VIEWS = ["team", "tree", "models"] as const;
export type PanelView = (typeof VIEWS)[number];
export type PanelMode = "full" | "docked" | "collapsed";

export interface PanelViews {
  readonly docked: PanelView;
  readonly full: PanelView;
}

export const isError = (a: Agent): boolean => a.bucket === "stalled" && a.severity === "error";

export const isPrompt = (a: Agent): boolean =>
  a.bucket === "stalled" && Boolean(a.prompt) && !isError(a);

export type PixelIconName =
  | "stalled"
  | "waiting"
  | "building"
  | "resting"
  | "boss"
  | "lead"
  | "sub"
  | "solo"
  | "error"
  | "prompt"
  | "note"
  | "check";

export const bucketIcon = (a: Agent): PixelIconName =>
  isError(a) ? "error" : isPrompt(a) ? "prompt" : a.bucket;

export const pinned = (a: Agent | null | undefined): boolean =>
  Boolean(a && a.important && !a.hidden);

/**
 * Resting and not pinned: what the default folds take. Not one with a notice nobody has read, nor
 * the one being read (`keepOpenNotice`): its row would go from under the pointer.
 */
export const folds = (a: Agent & NoticeOpen): boolean =>
  a.bucket === "resting" && !pinned(a) && (Boolean(a.hidden) || !(a.notice || a.noticeOpen));

export const isCrowned = (a: Agent): boolean => a.role === "boss";

/** Returns `null` unless the agent is Important and stopped; empty string means stopped with no extra reason. */
export function stoppedWhy(a: Agent): string | null {
  if (!pinned(a) || a.live) return null;
  return a.reason && !/^stopped$/i.test(a.reason) ? a.reason : "";
}

export const BUCKET_LABEL: Readonly<Record<Bucket, string | Msg>> = {
  stalled: msg("Stalled"),
  waiting: msg("Waiting"),
  building: msg("Building"),
  resting: msg("Resting"),
};

export const ROLE_LABEL: Readonly<Record<Agent["role"], string | Msg>> = {
  boss: msg("Boss"),
  lead: msg("Lead"),
  sub: msg("Subagent"),
  solo: msg("Solo"),
};

export const HARNESS_LABEL: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "gemini-cli": "Antigravity",
  t3: "Agentville Code",
};

export const AGENT_COLOR: Readonly<Record<string, string>> = {
  red: "#ef5350",
  orange: "#f5873a",
  yellow: "#e8b931",
  green: "#3fbf6f",
  cyan: "#22b8cf",
  blue: "#4c8df6",
  purple: "#a873f0",
  pink: "#ec5f9e",
};

export const COLOR_LABEL: Readonly<Record<string, string | Msg>> = {
  "": msg({ context: "Agent colour" })`None` as Msg,
  red: msg({ context: "Agent colour" })`Red` as Msg,
  orange: msg({ context: "Agent colour" })`Orange` as Msg,
  yellow: msg({ context: "Agent colour" })`Yellow` as Msg,
  green: msg({ context: "Agent colour" })`Green` as Msg,
  cyan: msg({ context: "Agent colour" })`Cyan` as Msg,
  blue: msg({ context: "Agent colour" })`Blue` as Msg,
  purple: msg({ context: "Agent colour" })`Purple` as Msg,
  pink: msg({ context: "Agent colour" })`Pink` as Msg,
};

export const agentColor = (a: Agent | null | undefined): string =>
  (a?.color ? AGENT_COLOR[a.color] : "") || "";

const MIN_MS = 60_000;

export function ago(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / MIN_MS);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

export function agoLong(ms: number): string | Msg {
  const m = Math.floor(Math.max(0, ms) / MIN_MS);
  if (m < 1) return msg("under a minute");
  if (m < 60) {
    return msg`${plural({ count: m }, { one: part`${{ count: m }} minute`, other: part`${{ count: m }} minutes` })}`;
  }
  const count = Math.floor(m / (m < 1440 ? 60 : 1440));
  return m < 1440
    ? msg`${plural({ count }, { one: part`${{ count }} hour`, other: part`${{ count }} hours` })}`
    : msg`${plural({ count }, { one: part`${{ count }} day`, other: part`${{ count }} days` })}`;
}

export const clock = (timestamp: number): string =>
  new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const shortId = (id: string): string =>
  (id.includes(":sub:") ? id.split(":sub:").pop()! : id.slice(id.indexOf(":") + 1)).slice(0, 8);

/** A relaunched job leaves its old, stopped copy behind. The engine hides that one by itself. */
export const isOlderCopy = (agent: Agent): boolean => Boolean(agent.replacedBy) && !agent.live;

/** The copy that replaced an older one, if the engine still lists it. */
export const currentCopy = (agent: Agent, agents: ReadonlyArray<Agent> = []): Agent | undefined =>
  isOlderCopy(agent) ? agents.find((item) => item.id === agent.replacedBy) : undefined;

export function changesLabel(c: AgentChanges): string | Msg {
  const added = (c.added || 0).toLocaleString();
  const removed = (c.removed || 0).toLocaleString();
  const count = c.files;
  return msg`+${{ added }} −${{ removed }} · ${plural({ count }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}`;
}

export interface InstructionFileInfo {
  readonly path: string;
  readonly over?: boolean;
  readonly why?: string;
}

export function instructionChipInfo(
  size: InstructionSize | undefined,
  resolve: MessageResolver = mSource,
): {
  readonly kb: number;
  readonly tip: string;
} | null {
  if (!size?.over) return null;
  const lines: string[] = [];
  for (const raw of size.files) {
    if (typeof raw !== "object" || raw === null) continue;
    const f = raw as InstructionFileInfo;
    if (!f.over || typeof f.path !== "string") continue;
    const base = f.path.split(/[\\/]/).pop() ?? f.path;
    lines.push(`${base}: ${f.why ?? ""}`);
  }
  lines.push(resolve(msg("Move procedures into skills and path rules into .claude/rules/")));
  return {
    kb: Math.max(1, Math.round(size.totalBytes / 1024)),
    tip: lines.join("\n"),
  };
}

const DEFAULT_VIEWS: PanelViews = { docked: "team", full: "team" };

export function viewsFrom(saved: unknown): PanelViews {
  if (!saved || typeof saved !== "object") return { ...DEFAULT_VIEWS };
  const record = saved as Record<string, unknown>;
  const pick = (key: "docked" | "full"): PanelView => {
    const value = record[key];
    return typeof value === "string" && (VIEWS as readonly string[]).includes(value)
      ? (value as PanelView)
      : "team";
  };
  return { docked: pick("docked"), full: pick("full") };
}
