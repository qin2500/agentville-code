import type { Agent } from "@t3tools/agentville-client";
import { openAgentTerminal } from "../terminal/store";
import { villageStore } from "../village/store";
import { openAgentMenu, selectAgent } from "./events";

/** Why the built-in terminal can't open this agent, as legacy `panel.termBlock` decides it. */
function terminalBlocked(agent: Agent) {
  if (villageStore.getState().snapshot?.term?.running.includes(agent.id)) return false;
  return (
    ["subagent", "teammate", "thread"].includes(agent.kind) ||
    agent.neverStarted ||
    (agent.harness === "claude-code" &&
      (agent.kind === "session" || Boolean(agent.reopened)) &&
      agent.live)
  );
}

/**
 * Double-click on an agent (village, list, tree): a T3 thread opens; otherwise its terminal when it
 * can have one, else its menu at the pointer, which says why.
 */
export function activateAgent(
  agent: Agent,
  at: { x: number; y: number },
  openThread?: (params: { environmentId: string; threadId: string }) => void,
) {
  const thread = agent.owner === "t3" ? agent.t3 : null;
  if (openThread && thread?.environmentId && thread.threadId) {
    openThread({ environmentId: thread.environmentId, threadId: thread.threadId });
  } else if (
    agent.owner !== "t3" &&
    villageStore.getState().snapshot?.term?.available &&
    !terminalBlocked(agent)
  ) {
    selectAgent(agent.id);
    openAgentTerminal(agent.id, agent.name);
  } else {
    openAgentMenu(agent.id, at);
  }
}
