import { msg, type Msg } from "gt-react";
import { selectAgent } from "../../address";
import { goToCurrentCopy, openInTerminal, terminalBlock } from "../../menu/activate";
import { openAgentSheet, patchAgent } from "../../menu/events";
import { useMux } from "../../mux/store";
import { hideAgent } from "../../notify/hideUndo";
import { villageStore } from "../../village/store";
import type { AgentAction } from "./types";

// Providing context makes gt-react return a Msg even for labels without substitutions.
const always = () => true;

export default [
  {
    // Before everything else (AgentMenu): what somebody wants who comes upon an older copy.
    id: "current",
    group: "open",
    label: msg({ context: "Agent menu" })`Go to the current copy` as Msg,
    when: ({ currentCopy }) => Boolean(currentCopy),
    run: ({ currentCopy }) => {
      if (currentCopy) goToCurrentCopy(currentCopy.id);
    },
  },
  {
    // Otherwise first in the menu, as legacy does.
    id: "term",
    group: "open",
    label: ({ agent }) => {
      const mux = useMux.getState();
      const there =
        (mux.open && mux.focus === agent.id) ||
        villageStore.getState().snapshot?.term?.running.includes(agent.id);
      return there
        ? (msg({ context: "Agent menu" })`In the terminal` as Msg)
        : (msg({ context: "Agent menu" })`Open in terminal` as Msg);
    },
    when: ({ agent }) =>
      agent.owner !== "t3" && Boolean(villageStore.getState().snapshot?.term?.available),
    blocked: ({ agent }) => terminalBlock(agent),
    run: ({ agent }) => openInTerminal(agent),
  },
  {
    id: "open",
    group: "open",
    label: msg({ context: "Agent menu" })`Open agent sheet` as Msg,
    when: ({ surface }) => surface !== "sheet",
    run: ({ agent }) => openAgentSheet(agent.id),
  },
  {
    id: "showvillage",
    group: "open",
    label: msg({ context: "Agent menu" })`Show in village` as Msg,
    when: always,
    run: ({ agent }) => {
      selectAgent(agent.id);
      window.dispatchEvent(new Event("agentville:reveal"));
    },
  },
  {
    id: "copy-id",
    group: "open",
    label: msg({ context: "Agent menu" })`Copy agent ID` as Msg,
    when: always,
    run: ({ agent }) => navigator.clipboard.writeText(agent.id),
  },
  {
    id: "important",
    group: "manage",
    label: ({ agent }) =>
      agent.important
        ? (msg({ context: "Agent menu" })`Unmark important` as Msg)
        : (msg({ context: "Agent menu" })`Mark important` as Msg),
    title: msg({
      context: "Agent menu",
    })`Important agents are never folded away or tidied out of view (only Hide removes them), and come back with Restore after crash` as Msg,
    when: ({ agent }) => !["subagent", "teammate", "thread"].includes(agent.kind),
    run: ({ agent }) => patchAgent(agent.id, { important: agent.important ? null : true }),
  },
  {
    id: "edit",
    group: "manage",
    label: msg({ context: "Agent menu" })`Edit…` as Msg,
    when: always,
    run: ({ agent }) => openAgentSheet(agent.id, true),
  },
  {
    id: "hide",
    group: "danger",
    label: msg({ context: "Agent menu" })`Hide in village` as Msg,
    when: ({ agent }) => !agent.hidden,
    run: ({ agent }) => hideAgent(agent),
  },
  {
    id: "unhide",
    group: "manage",
    label: msg({ context: "Agent menu" })`Show in village again` as Msg,
    when: ({ agent }) => agent.hidden,
    run: ({ agent }) => patchAgent(agent.id, { hidden: false }),
  },
] satisfies readonly AgentAction[];
