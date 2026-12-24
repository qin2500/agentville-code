/** Hiding an agent says where it went and offers to take it back, as legacy did. */
import { getMessages, msg } from "gt-react";

import { failureReason, patchAgent } from "../menu/events";
import { usePanelStore } from "../panel/panelStore";
import { villageStore } from "../village/store";
import { showAgentvilleToast } from "./toast";

export async function hideAgent(agent: { readonly id: string; readonly name: string }) {
  await patchAgent(agent.id, { hidden: true });
  const panel = usePanelStore.getState();
  if (panel.selectedId === agent.id && !panel.filters.showHidden) panel.selectAgent(null);
  const m = await getMessages();
  const agents = villageStore.getState().snapshot?.agents ?? [];
  // The poll may not show this one as hidden yet.
  const count = agents.filter((a) => a.hidden || a.id === agent.id).length || 1;
  showAgentvilleToast(
    m(
      msg`${{ name: agent.name }} hidden. Find it under “${{ count }} hidden” at the top of the list.`,
    ),
    {
      label: m(msg`Undo`),
      run: () =>
        void patchAgent(agent.id, { hidden: false }).catch((cause: unknown) => {
          const reason = failureReason(cause, m);
          showAgentvilleToast(m(msg`Couldn't unhide: ${{ reason }}`));
        }),
    },
    8_000,
  );
}
