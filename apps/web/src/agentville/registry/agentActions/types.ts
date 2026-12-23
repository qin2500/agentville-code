import type { Agent } from "@t3tools/agentville-client";
import type { Msg } from "gt-react";

/** What an action sees when the agent menu, sheet or a shortcut offers it. */
export interface AgentActionContext {
  readonly agent: Agent;
  /** Where the action was offered from. */
  readonly surface: "menu" | "sheet" | "shortcut" | "village";
}

/**
 * One entry in the agent menu and sheet. MENU owns `core.ts` and the renderer; other work packages add
 * `act-*.ts` files here, each default-exporting a readonly array of these.
 */
export interface AgentAction {
  readonly id: string;
  readonly label: Msg | ((ctx: AgentActionContext) => Msg);
  /** Group shown as a menu section, in this order: open, launch, manage, account, danger. */
  readonly group: "open" | "launch" | "manage" | "account" | "danger";
  readonly when: (ctx: AgentActionContext) => boolean;
  readonly run: (ctx: AgentActionContext) => void | Promise<void>;
  /** A longer explanation, as the item's tooltip. */
  readonly title?: Msg;
  /** Asks before running, with this text. */
  readonly confirm?: Msg;
}
