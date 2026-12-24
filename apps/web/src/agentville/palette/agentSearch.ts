import type { Agent } from "@t3tools/agentville-client";

import { BUCKET_RANK } from "../panel/model";
import { matchesQuery } from "../panel/teamLayout";

export const PALETTE_AGENT_LIMIT = 8;

/** Where the query matched, best first. The match itself is the panel search's. */
function matchRank(agent: Agent, q: string): number {
  const name = agent.name.toLowerCase();
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (name.includes(` ${q}`)) return 2;
  if (name.includes(q)) return 3;
  if (agent.title.toLowerCase().includes(q)) return 4;
  if (agent.project.toLowerCase().includes(q)) return 5;
  return 6;
}

/** The best few agents for a query; among equal matches, those that need you come first. */
export function searchAgents(
  agents: ReadonlyArray<Agent>,
  query: string,
  showHidden: boolean,
): ReadonlyArray<Agent> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return agents
    .filter((agent) => (showHidden || !agent.hidden) && matchesQuery(agent, q))
    .map((agent) => ({ agent, rank: matchRank(agent, q) }))
    .toSorted(
      (a, b) => a.rank - b.rank || BUCKET_RANK[a.agent.bucket] - BUCKET_RANK[b.agent.bucket],
    )
    .slice(0, PALETTE_AGENT_LIMIT)
    .map(({ agent }) => agent);
}
