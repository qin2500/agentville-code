/** "+ Terminal", "+ Claude" (B14) and Observe (B15): the engine starts the pane, then it opens. */
import type { PlainTermKind } from "@t3tools/agentville-contracts";
import { getMessages, msg } from "gt-react";

import { engineActions, type ActionOutcome } from "../mux/actions";
import { openAgentTerminal, splitPane } from "../mux/store";
import { showAgentvilleToast } from "../notify/toast";

/** A plain pane takes the focused pane, as opening any terminal does. `cwd`: else the home folder. */
export async function openPlainPane(
  kind: PlainTermKind,
  cwd?: string,
): Promise<ActionOutcome<unknown>> {
  const outcome = await engineActions().openPlain(kind, cwd);
  if (outcome._tag === "Done") openAgentTerminal(outcome.value.id, outcome.value.name);
  return outcome;
}

/** The same from outside the terminal view, which would say why it failed: here a toast does. */
export async function openPlainPaneFromList(kind: PlainTermKind, cwd?: string): Promise<void> {
  const outcome = await openPlainPane(kind, cwd);
  if (outcome._tag === "Done") return;
  const m = await getMessages();
  const why =
    outcome._tag === "Unreachable"
      ? m(msg("the Agentville server isn't reachable."))
      : (outcome.error ?? String(outcome.status));
  showAgentvilleToast(m(msg`Couldn't open it: ${{ why }}`));
}

/** The observer opens on the right of the agent it watches, or alone when that pane is gone. */
export async function openObserverPane(targetId: string): Promise<ActionOutcome<unknown>> {
  const outcome = await engineActions().openObserver(targetId);
  if (outcome._tag !== "Done") return outcome;
  const { id, name } = outcome.value;
  if (!splitPane(id, targetId, "right", name)) openAgentTerminal(id, name);
  return outcome;
}
