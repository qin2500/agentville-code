/**
 * Double-click on a row, as legacy `app.activate`: a T3 agent opens its thread; any other agent
 * opens in the village terminal when the engine can, else the caller says why.
 */
import type { Agent } from "@t3tools/agentville-client";
import { openAgentTerminal } from "../terminal/store";
import type { AgentsSnapshot } from "./model";

export type BlockedReason = "lead" | "never-started" | "elsewhere" | "unavailable";

function blockedReason(agent: Agent): BlockedReason | null {
  if (["subagent", "teammate", "thread"].includes(agent.kind)) return "lead";
  if (agent.neverStarted) return "never-started";
  // A job reopened in a terminal is that live session: attaching would start a second process.
  if (
    agent.harness === "claude-code" &&
    (agent.kind === "session" || agent.reopened) &&
    agent.live
  ) {
    return "elsewhere";
  }
  return null;
}

export function activateAgent(
  agent: Agent,
  options: {
    readonly term: AgentsSnapshot["term"];
    readonly byId: ReadonlyMap<string, Agent>;
    readonly onThread?: ((agent: Agent) => void) | undefined;
    readonly onBlocked: (agent: Agent, reason: BlockedReason) => void;
    /** Asks before swapping an older copy for the one that replaced it. */
    readonly confirmOlderCopy: (older: Agent, current: Agent) => boolean;
  },
): void {
  if (agent.owner === "t3") {
    options.onThread?.(agent);
    return;
  }
  const { term } = options;
  const running = term?.running.includes(agent.id) ?? false;
  const reason = term?.available ? (running ? null : blockedReason(agent)) : "unavailable";
  if (reason) {
    options.onBlocked(agent, reason);
    return;
  }
  // An agent that runs inside a plain terminal opens that pane, never a second terminal.
  const pane = term?.plain.find((item) => item.agentId === agent.id);
  if (pane) {
    openAgentTerminal(pane.id, pane.title);
    return;
  }
  // An older copy of a relaunched job: opening it would restart the old one.
  const current = agent.replacedBy ? options.byId.get(agent.replacedBy) : undefined;
  let target = agent;
  if (current && !agent.live) {
    if (!options.confirmOlderCopy(agent, current)) return;
    target = current;
  }
  openAgentTerminal(target.id, target.name);
}
