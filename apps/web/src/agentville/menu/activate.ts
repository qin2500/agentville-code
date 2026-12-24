import { ActionSuccess, type Agent } from "@t3tools/agentville-client";
import { getMessages, msg, type Msg } from "gt-react";
import { ensureLocalApi } from "../../localApi";
import { selectAgent } from "../address";
import { useMux } from "../mux/store";
import { currentCopy } from "../panel/model";
import { openAgentTerminal } from "../terminal/store";
import { villageClient, villageStore } from "../village/store";
import { failureReason, openAgentMenu } from "./events";

const inBuiltIn = (agent: Agent) =>
  villageStore.getState().snapshot?.term?.running.includes(agent.id) ?? false;

/** Why no terminal window can open this agent, as legacy `panel.openBlock` decides it. */
export function openBlock(agent: Agent): string | Msg | null {
  if (agent.owner === "t3") return msg("Open its thread instead");
  if (["subagent", "teammate", "thread"].includes(agent.kind)) return msg("Open its lead instead");
  if (agent.neverStarted)
    return msg("This launch failed before it started, so there's no session to open");
  if (inBuiltIn(agent)) return msg("Running in the built-in terminal; use Pop out");
  // A job reopened in a terminal is that live session: attaching would start a second process.
  if (
    agent.harness === "claude-code" &&
    (agent.kind === "session" || Boolean(agent.reopened)) &&
    agent.live
  )
    return msg("Already running in another terminal");
  return null;
}

/** Why the built-in terminal can't open this agent, as legacy `panel.termBlock` decides it. */
export function terminalBlock(agent: Agent): string | Msg | null {
  return agent.owner !== "t3" && inBuiltIn(agent) ? null : openBlock(agent);
}

let opening = false;

/**
 * The O key: the agent's session in the machine's own terminal app. Resolves to what to say, or null
 * while an earlier open is still on its way. Never retried: a window may already be there.
 */
export async function openInTerminalApp(agent: Agent): Promise<string | null> {
  const m = await getMessages();
  const terminal = villageStore.getState().snapshot?.open?.terminal;
  const block = openBlock(agent);
  if (block) return m(block);
  if (!terminal) return m(msg("No supported terminal on this machine."));
  if (opening) return null;
  opening = true;
  try {
    await villageClient.post("open/" + encodeURIComponent(agent.id), {}, ActionSuccess);
    const app = terminal.charAt(0).toUpperCase() + terminal.slice(1);
    return m(msg`Opened ${{ name: agent.name }} in ${{ app }}`);
  } catch (error) {
    if (error instanceof TypeError)
      return m(msg("Couldn't open: the Agentville server isn't reachable."));
    return failureReason(error, m);
  } finally {
    opening = false;
  }
}

function openTerminal(agent: Agent) {
  selectAgent(agent.id);
  openAgentTerminal(agent.id, agent.name);
}

/** The copy that replaced a relaunched job, unless this one still runs or sits in a plain pane. */
function replacement(agent: Agent) {
  const snapshot = villageStore.getState().snapshot;
  if (snapshot?.term?.plain.some((pane) => pane.agentId === agent.id)) return undefined;
  return currentCopy(agent, snapshot?.agents);
}

/** Goes from an older copy's menu to the current one, as a link to it does. */
export function goToCurrentCopy(id: string) {
  selectAgent(id);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  // The closing menu gives the keyboard back to the older copy's row, which can fold away with the
  // selection. Either way it belongs on the current copy's row.
  window.setTimeout(() => {
    const active = document.activeElement;
    if (active === document.body || active?.closest("[data-av-row]"))
      document.querySelector<HTMLElement>(`[data-av-row][data-id="${CSS.escape(id)}"]`)?.focus();
  });
}

/** Opening an older copy would restart it, so ask first. Cancel opens nothing. */
async function offerCurrentCopy(older: Agent, current: Agent) {
  const m = await getMessages();
  const question = msg`This "${{ name: older.name }}" is an older copy. A newer "${{ newer: current.name }}" replaced it, and opening this one would restart the old copy.\n\nConfirm opens the current one. Cancel keeps this old copy closed (use "Copy attach command" if you really need it).`;
  if (await ensureLocalApi().dialogs.confirm(m(question))) openTerminal(current);
}

/** The agent menu's "Open in terminal": an older copy asks first. */
export function openInTerminal(agent: Agent) {
  const { open, focus } = useMux.getState();
  if (open && focus === agent.id) {
    // Already there: it only gets the keyboard, once the menu has left the top layer.
    window.setTimeout(() =>
      document
        .querySelector<HTMLElement>(
          `[data-agentville-terminal-pane="${CSS.escape(agent.id)}"] textarea`,
        )
        ?.focus(),
    );
    return;
  }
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
