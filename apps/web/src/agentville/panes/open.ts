/** "+ Terminal", "+ Claude" (B14) and Observe (B15): the engine starts the pane, then it opens. */
import type { PlainTermKind } from "@t3tools/agentville-contracts";

import { engineActions, type ActionOutcome } from "../mux/actions";
import { openAgentTerminal, splitPane } from "../mux/store";

/** A plain pane takes the focused pane, as opening any terminal does. */
export async function openPlainPane(kind: PlainTermKind): Promise<ActionOutcome<unknown>> {
  const outcome = await engineActions().openPlain(kind);
  if (outcome._tag === "Done") openAgentTerminal(outcome.value.id, outcome.value.name);
  return outcome;
}

/** The observer opens on the right of the agent it watches, or alone when that pane is gone. */
export async function openObserverPane(targetId: string): Promise<ActionOutcome<unknown>> {
  const outcome = await engineActions().openObserver(targetId);
  if (outcome._tag !== "Done") return outcome;
  const { id, name } = outcome.value;
  if (!splitPane(id, targetId, "right", name)) openAgentTerminal(id, name);
  return outcome;
}
