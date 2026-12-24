import type { Msg } from "gt-react";
import type { ComponentType } from "react";

export const topbar = Object.entries(
  import.meta.glob<ComponentType>("./topbar/*.tsx", { eager: true, import: "default" }),
);
/** @public Read by the work package that adds the first file here. */
export const agentActions = import.meta.glob("./agentActions/*.ts");

export interface AgentvilleCommand {
  readonly id: string;
  readonly title: string | Msg;
  readonly to: "/village" | "/settings/agentville";
  readonly shortcutCommand?: "village.open";
  /** Opens the command's surface once its page is there. Rejects when it can't. */
  readonly open?: () => Promise<void>;
}

export const commands = Object.values(
  import.meta.glob<AgentvilleCommand | ReadonlyArray<AgentvilleCommand>>("./commands/*.ts", {
    eager: true,
    import: "default",
  }),
).flat();
