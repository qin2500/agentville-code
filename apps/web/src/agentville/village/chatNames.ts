import type { AgentsSnapshot } from "@t3tools/agentville-contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AGENTVILLE_CODE_UNNAMED_CHAT } from "@t3tools/shared/agentvilleCodeIdentity";
import { readThreadShell } from "../../state/entities";

/**
 * Calls the app's own chats what the sidebar calls them. That title can be the person's first
 * message, so the bridge keeps it from the engine, and only the page adds it. The page doesn't hold
 * every chat: idle subagents and older settled ones are left out. Those keep a name somebody chose.
 * `snapshot.gateway` stays as it came: its names go back to the engine when a route is saved.
 */
export function nameChats(snapshot: AgentsSnapshot): AgentsSnapshot {
  const agents = snapshot.agents.map((agent) => {
    const { environmentId, threadId } = agent.t3 ?? {};
    if (!environmentId || !threadId) return agent;
    const ref = scopeThreadRef(EnvironmentId.make(environmentId), ThreadId.make(threadId));
    const title =
      readThreadShell(ref)?.title.trim() ||
      (agent.title === AGENTVILLE_CODE_UNNAMED_CHAT ? "New thread" : null);
    return title ? { ...agent, name: agent.overrides?.name ?? title, title } : agent;
  });
  return { ...snapshot, agents };
}
