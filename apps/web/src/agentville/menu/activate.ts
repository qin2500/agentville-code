import type { Agent } from "@t3tools/agentville-client";
import { getMessages, msg, type Msg } from "gt-react";
import { ensureLocalApi } from "../../localApi";
import { useMux } from "../mux/store";
import { openAgentTerminal } from "../terminal/store";
import { villageStore } from "../village/store";
import { openAgentMenu, selectAgent } from "./events";

/** Why the built-in terminal can't open this agent, as legacy `panel.termBlock` decides it. */
export function terminalBlock(agent: Agent): string | Msg | null {
  if (villageStore.getState().snapshot?.term?.running.includes(agent.id)) return null;
  if (["subagent", "teammate", "thread"].includes(agent.kind)) return msg("Open its lead instead");
  if (agent.neverStarted)
    return msg("This launch failed before it started, so there's no session to open");
  // A job reopened in a terminal is that live session: attaching would start a second process.
  if (
    agent.harness === "claude-code" &&
    (agent.kind === "session" || Boolean(agent.reopened)) &&
    agent.live
  )
    return msg("Already running in another terminal");
  return null;
}

function openTerminal(agent: Agent) {
  selectAgent(agent.id);
  openAgentTerminal(agent.id, agent.name);
}

/** The copy that replaced a relaunched job, unless this one still runs or sits in a plain pane. */
function replacement(agent: Agent) {
  const snapshot = villageStore.getState().snapshot;
  if (!agent.replacedBy || agent.live) return undefined;
  if (snapshot?.term?.plain.some((pane) => pane.agentId === agent.id)) return undefined;
  return snapshot?.agents.find((item) => item.id === agent.replacedBy);
}

/** Opening an older copy would restart it, so ask first. Cancel opens nothing. */
async function offerCurrentCopy(older: Agent, current: Agent) {
  const m = await getMessages();
  const question = msg`This "${{ name: older.name }}" is an older copy. A newer "${{ newer: current.name }}" replaced it, and opening this one would restart the old copy.\n\nConfirm opens the current one. Cancel keeps this old copy closed (use "Copy attach command" if you really need it).`;
  if (await ensureLocalApi().dialogs.confirm(m(question))) openTerminal(current);
}

/** The agent menu's "Open in terminal": an older copy asks first. */
export function openInTerminal(agent: Agent) {
  const current = replacement(agent);
  if (current) void offerCurrentCopy(agent, current);
  else openTerminal(agent);
}

/** With the terminal view open, picking another agent shows it there too, when it can be. */
export function switchOpenTerminal(agent: Agent) {
  const { open, focus } = useMux.getState();
  if (!open || focus === agent.id || agent.owner === "t3") return;
  // Never ask about, or restart, an older copy just because it was clicked.
  if (!terminalBlock(agent) && !replacement(agent)) openAgentTerminal(agent.id, agent.name);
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
    !terminalBlock(agent)
  ) {
    openInTerminal(agent);
  } else {
    openAgentMenu(agent.id, at);
  }
}
