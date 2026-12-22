import { msg, type Msg } from "gt-react";
import { openAgentSheet, patchAgent, selectAgent } from "../../menu/events";
import type { AgentAction } from "./types";

// Providing context makes gt-react return a Msg even for labels without substitutions.
const always = () => true;
export default [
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
    id: "copy",
    group: "open",
    label: ({ agent }) =>
      agent.resume?.startsWith("claude attach ")
        ? (msg({ context: "Agent menu" })`Copy attach command` as Msg)
        : (msg({ context: "Agent menu" })`Copy resume command` as Msg),
    when: ({ agent }) => Boolean(agent.resume),
    run: ({ agent }) => navigator.clipboard.writeText(agent.resume!),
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
    run: ({ agent }) => patchAgent(agent.id, { hidden: true }),
  },
  {
    id: "unhide",
    group: "manage",
    label: msg({ context: "Agent menu" })`Show in village again` as Msg,
    when: ({ agent }) => agent.hidden,
    run: ({ agent }) => patchAgent(agent.id, { hidden: null }),
  },
] satisfies readonly AgentAction[];
