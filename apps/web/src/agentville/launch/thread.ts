import type { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { newMessageId, newThreadId } from "~/lib/utils";

export function firstTurn(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  instanceId: ProviderInstanceId,
  model: string,
  prompt: string,
  name: string,
) {
  const modelSelection = { instanceId, model };
  const createdAt = new Date().toISOString();
  const settings = {
    modelSelection,
    runtimeMode: "approval-required",
    interactionMode: "default",
    createdAt,
  } as const;
  return {
    environmentId,
    input: {
      ...settings,
      threadId: newThreadId(),
      message: { messageId: newMessageId(), role: "user" as const, text: prompt, attachments: [] },
      bootstrap: {
        createThread: {
          ...settings,
          projectId,
          title: name.trim() || prompt.trim().slice(0, 80),
          branch: null,
          worktreePath: null,
        },
      },
    },
  };
}
