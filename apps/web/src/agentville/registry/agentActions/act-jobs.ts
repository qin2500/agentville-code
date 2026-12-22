import { ActionSuccess } from "@t3tools/agentville-client";
import { msg, type Msg } from "gt-react";
import { canOpen, useLaunch } from "../../launch/actions";
import { villageClient, villageStore } from "../../village/store";
import type { AgentAction, AgentActionContext } from "./types";

// GT returns strings for static messages. Keep the shared MENU seam unchanged.
type MenuAction = Omit<AgentAction, "label" | "confirm"> & {
  readonly label: string | Msg | ((ctx: AgentActionContext) => string | Msg);
  readonly confirm?: string | Msg;
};

function external({ agent }: AgentActionContext) {
  return agent.owner !== "t3" && !["subagent", "teammate", "thread"].includes(agent.kind);
}
function available({ agent }: AgentActionContext) {
  const snapshot = villageStore.getState().snapshot;
  return canOpen(agent) && !!snapshot?.open?.terminal && !snapshot.term?.running.includes(agent.id);
}

export default [
  {
    id: "open-external",
    group: "open",
    label: msg("Open in external terminal"),
    when: available,
    async run(ctx) {
      const agent = villageStore.getState().snapshot?.agents.find((a) => a.id === ctx.agent.id);
      if (!agent || !available({ ...ctx, agent })) return;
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
    confirm: msg("Restart this job with permissions bypassed? This interrupts its current work."),
    when: (ctx) =>
      external(ctx) &&
      ctx.agent.kind === "job" &&
      ctx.agent.harness === "claude-code" &&
      !!ctx.agent.jobId &&
      typeof ctx.agent.permissionMode === "string" &&
      ctx.agent.permissionMode !== "bypassPermissions",
    async run(ctx) {
      if (external(ctx))
        await villageClient.post(
          "agents/" + encodeURIComponent(ctx.agent.id) + "/bypass",
          {},
          ActionSuccess,
        );
    },
  },
  {
    id: "stop",
    group: "danger",
    label: msg("Stop job…"),
    when: (ctx) =>
      external(ctx) &&
      ctx.agent.kind === "job" &&
      !(ctx.agent.live && ctx.agent.reopened) &&
      (ctx.agent.live || ctx.agent.bucket !== "resting"),
    run: ({ agent }) => useLaunch.setState({ request: { kind: "stop", agent } }),
  },
] satisfies readonly MenuAction[];
