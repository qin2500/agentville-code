import type { Agent, AgentsState } from "@t3tools/agentville-client";
import { msg, type Msg } from "gt-react";

export type AgentsSnapshot = NonNullable<AgentsState["snapshot"]>;
export type AgentPullRequest = Agent["prs"][number];
export type PullRequestChecks = NonNullable<AgentPullRequest["checks"]>;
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

export const hasNotice = (a: Agent | null | undefined): boolean => Boolean(a?.notice);

export const noticeLine = (n: NonNullable<Agent["notice"]> | null | undefined): string =>
  String(n?.title || n?.message || "")
    .split("\n")
    .find((l) => l.trim())
    ?.trim() || "Notification";

export const displayState = (a: Agent): "notice" | Bucket => (hasNotice(a) ? "notice" : a.bucket);

export const pinned = (a: Agent | null | undefined): boolean =>
  Boolean(a && a.important && !a.hidden);

export const folds = (a: Agent): boolean => a.bucket === "resting" && !pinned(a);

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

const AGENT_COLOR: Readonly<Record<string, string>> = {
  red: "#ef5350",
  orange: "#f5873a",
  yellow: "#e8b931",
  green: "#3fbf6f",
  cyan: "#22b8cf",
  blue: "#4c8df6",
  purple: "#a873f0",
  pink: "#ec5f9e",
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

export function agoLong(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / MIN_MS);
  if (m < 1) return "under a minute";
  const n = m < 60 ? m : m < 1440 ? Math.floor(m / 60) : Math.floor(m / 1440);
  const unit = m < 60 ? "minute" : m < 1440 ? "hour" : "day";
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

export const clock = (timestamp: number): string =>
  new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const safeHref = (href: string | null | undefined): string | null =>
  href && /^https?:\/\//i.test(href) ? href : null;

export const shortId = (id: string): string =>
  (id.includes(":sub:") ? id.split(":sub:").pop()! : id.slice(id.indexOf(":") + 1)).slice(0, 8);

const PR_STATE: Readonly<Record<string, string>> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

const PR_REVIEW: Readonly<Record<string, string>> = {
  approved: "Approved",
  changes: "Changes requested",
  required: "Review required",
};

export function changesLabel(c: AgentChanges): string {
  const added = (c.added || 0).toLocaleString();
  const removed = (c.removed || 0).toLocaleString();
  return `+${added} −${removed} · ${c.files} file${c.files === 1 ? "" : "s"}`;
}

export function checksText(c: PullRequestChecks | null | undefined): string {
  if (!c) return "";
  const parts = [
    c.failed ? `${c.failed} failed` : "",
    c.pending ? `${c.pending} pending` : "",
    c.passed ? `${c.passed} passed` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no checks";
}

export interface PrTone {
  readonly state: string;
  readonly failing: boolean;
  readonly words: string;
}

export function prTone(p: AgentPullRequest): PrTone {
  if (!p.state) return { state: "", failing: false, words: "" };
  const active = p.state === "open" || p.state === "draft";
  const failed = p.checks?.failed ?? 0;
  const pending = p.checks?.pending ?? 0;
  const failing = failed > 0 && active;
  const words = [
    PR_STATE[p.state] ?? "",
    failing
      ? `${failed} check${failed === 1 ? "" : "s"} failing`
      : pending > 0 && active
        ? "checks running"
        : "",
    p.review ? (PR_REVIEW[p.review] ?? "") : "",
  ]
    .filter(Boolean)
    .join(", ");
  return { state: p.state, failing, words };
}

export interface InstructionFileInfo {
  readonly path: string;
  readonly over?: boolean;
  readonly why?: string;
}

export function instructionChipInfo(size: InstructionSize | undefined): {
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
  lines.push("Move procedures into skills and path rules into .claude/rules/");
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
