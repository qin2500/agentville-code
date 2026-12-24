import {
  ActionPreview,
  ActionSuccess,
  type Agent,
  type EngineClient,
} from "@t3tools/agentville-client";
import { create } from "zustand";

export type LaunchRequest =
  | { kind: "start"; cwd?: string | null }
  | { kind: "fork" | "stop"; agent: Agent }
  | { kind: "bypass"; agent: Agent };
export const useLaunch = create<{ request: LaunchRequest | null }>(() => ({ request: null }));

export function canOpen(
  agent: Pick<
    Agent,
    "owner" | "kind" | "harness" | "neverStarted" | "live" | "reopened" | "jobId" | "replacedBy"
  >,
) {
  if (
    agent.owner === "t3" ||
    agent.neverStarted ||
    agent.replacedBy ||
    !["session", "job"].includes(agent.kind)
  )
    return false;
  if (agent.harness === "codex") return !agent.live;
  if (agent.harness !== "claude-code") return false;
  return (
    !agent.live ||
    (agent.kind === "job" && !agent.reopened && /^[0-9a-f]{8}$/.test(agent.jobId ?? ""))
  );
}

export function previewAction(client: EngineClient, body: Record<string, unknown>) {
  return client.post("act/preview", body, ActionPreview);
}

export function runAction(client: EngineClient, preview: ActionPreview) {
  return client.post(
    "act/run",
    { confirm: preview.confirm, provider: preview.provider },
    ActionSuccess,
  );
}
