import type { Agent } from "@t3tools/agentville-client";
import { useGT, useMessages } from "gt-react";

import { BUCKET_LABEL, isError, isPrompt, stoppedWhy } from "./model";

/** An agent's state in a word or two, as the tree and the command palette show it. */
export function useAgentStatus() {
  const gt = useGT();
  const m = useMessages();
  return (agent: Agent) => {
    const why = stoppedWhy(agent);
    if (why !== null) return why ? gt`Stopped · ${{ why }}` : gt`Stopped`;
    if (isError(agent)) return gt`Error`;
    if (isPrompt(agent)) return gt`Needs a click`;
    return agent.bucket === "stalled" ? gt`Needs you` : m(BUCKET_LABEL[agent.bucket]);
  };
}
