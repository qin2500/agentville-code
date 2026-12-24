import { ActionSuccess } from "@t3tools/agentville-client";
import { msg, type Msg } from "gt-react";
import { canOpen, useLaunch } from "../../launch/actions";
import { openBlock } from "../../menu/activate";
import { isOlderCopy } from "../../panel/model";
import { villageClient, villageStore } from "../../village/store";
import type { AgentAction, AgentActionContext } from "./types";

// GT returns strings for static messages. Keep the shared MENU seam unchanged.
type MenuAction = Omit<AgentAction, "label"> & {
  readonly label: string | Msg | ((ctx: AgentActionContext) => string | Msg);
};

function external({ agent }: AgentActionContext) {
  return agent.owner !== "t3" && !["subagent", "teammate", "thread"].includes(agent.kind);
}
function available({ agent }: AgentActionContext) {
  return canOpen(agent) && !!villageStore.getState().snapshot?.open?.terminal;
}

export default [
  {
    id: "open-external",
    group: "open",
    label: msg("Open in external terminal"),
    when: available,
    // In the built-in terminal, say: a second window would be a second client of the same session.
    blocked: ({ agent }) => openBlock(agent),
    async run(ctx) {
      const agent = villageStore.getState().snapshot?.agents.find((a) => a.id === ctx.agent.id);
      if (!agent || !available({ ...ctx, agent }) || openBlock(agent)) return;
      await villageClient.post("open/" + encodeURIComponent(agent.id), {}, ActionSuccess);
    },
  },
  {
    id: "copy-command",
    group: "open",
    label: ({ agent }) =>
      agent.resume?.startsWith("claude attach ")
        ? msg("Copy attach command")
        : msg("Copy resume command"),
    when: (ctx) => external(ctx) && !!ctx.agent.resume,
    async run(ctx) {
      if (external(ctx) && ctx.agent.resume) await navigator.clipboard.writeText(ctx.agent.resume);
    },
  },
  {
    id: "new-agent",
    group: "launch",
    label: msg("New agent"),
    when: () => true,
    run: ({ agent }) => useLaunch.setState({ request: { kind: "start", cwd: agent.cwd } }),
  },
  {
    id: "fork",
    group: "launch",
    label: msg("Fork…"),
    when: (ctx) => external(ctx) && ctx.agent.harness === "claude-code" && !ctx.agent.neverStarted,
    run: ({ agent }) => useLaunch.setState({ request: { kind: "fork", agent } }),
  },
  {
    id: "bypass",
    group: "danger",
    label: msg("Switch to bypass permissions…"),
    when: (ctx) =>
      external(ctx) &&
      ctx.agent.kind === "job" &&
      ctx.agent.harness === "claude-code" &&
      !!ctx.agent.jobId &&
      typeof ctx.agent.permissionMode === "string" &&
      ctx.agent.permissionMode !== "bypassPermissions" &&
      // It restarts the job: an older copy would run again, beside the current one.
      !isOlderCopy(ctx.agent),
    run: ({ agent }) => useLaunch.setState({ request: { kind: "bypass", agent } }),
  },
  {
    id: "stop",
    group: "danger",
    // Offered on everything that runs. For what only its own terminal can stop, the dialog says so.
    label: ({ agent }) => (agent.kind === "job" ? msg("Stop job…") : msg("Stop…")),
    when: (ctx) => external(ctx) && (ctx.agent.live || ctx.agent.bucket !== "resting"),
    run: ({ agent }) => useLaunch.setState({ request: { kind: "stop", agent } }),
  },
] satisfies readonly MenuAction[];
