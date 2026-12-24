/**
 * Plain panes (B14) and observers (B15): engine terminals with no agent behind them. When a
 * claude or codex session starts inside one, the engine links that agent to the pane
 * (`term.plain[].agentId`); the agent then opens this pane, which takes its name.
 */
import { PLAIN_TERM_PREFIX, type AgentsSnapshot } from "@t3tools/agentville-contracts";

export const isPlainPane = (id: string): boolean => id.startsWith(PLAIN_TERM_PREFIX);

const entry = (snapshot: AgentsSnapshot | null, id: string) =>
  snapshot?.term?.plain.find((item) => item.id === id) ?? null;

/** The plain pane an agent runs in, or null. */
export const paneOfAgent = (snapshot: AgentsSnapshot | null, agentId: string): string | null =>
  snapshot?.term?.plain.find((item) => item.agentId === agentId)?.id ?? null;

/** The agent running in a plain pane, or null. */
export const agentOfPane = (snapshot: AgentsSnapshot | null, id: string): string | null =>
  entry(snapshot, id)?.agentId ?? null;

/** An observer pane stays in Agentville: it runs with its own settings and never pops out. */
export const isObserverPane = (snapshot: AgentsSnapshot | null, id: string): boolean =>
  isPlainPane(id) && entry(snapshot, id)?.kind === "observer";

/** A plain pane with no agent in it: nobody can find it again once it leaves the screen. */
export const isOrphanPlainPane = (snapshot: AgentsSnapshot | null, id: string): boolean =>
  isPlainPane(id) && !entry(snapshot, id)?.agentId;

/** A pane's name: its agent's, a plain pane's (or its linked agent's), else what it opened with. */
export function paneName(
  snapshot: AgentsSnapshot | null,
  id: string,
  fallback: string | undefined,
): string {
  const plain = entry(snapshot, id);
  const agentId = plain ? plain.agentId : id;
  const agent = agentId ? snapshot?.agents.find((item) => item.id === agentId) : undefined;
  return agent?.name ?? plain?.title ?? fallback ?? id;
}

/** An observer can watch a Claude Code job or session (never a plain pane or another observer). */
export function isObservable(snapshot: AgentsSnapshot | null, id: string): boolean {
  if (isPlainPane(id)) return false;
  const agent = snapshot?.agents.find((item) => item.id === id);
  return agent?.harness === "claude-code" && (agent.kind === "job" || agent.kind === "session");
}

/**
 * Whether a pane's id still means something: a known agent, one the engine listed that this build
 * can't read, or a plain pane.
 */
export const isKnownPane = (snapshot: AgentsSnapshot | null, id: string): boolean =>
  !snapshot ||
  !!entry(snapshot, id) ||
  snapshot.agents.some((item) => item.id === id) ||
  !!snapshot.unreadAgentIds?.includes(id);
