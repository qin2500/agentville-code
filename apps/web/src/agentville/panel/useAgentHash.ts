/** `#agent=<id>` in the address: written on every selection, and followed when the page opens. */
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { readAgentHash, selectAgent } from "../menu/events";
import { usePanelStore } from "./panelStore";

export function useAgentHash(
  ready: boolean,
  /** `changed`: the address changed while the page was open, rather than being opened with it. */
  show: (id: string | null, changed: boolean) => void,
): void {
  // Read once, before anything can rewrite the address.
  const [linked] = useState(readAgentHash);
  const followed = useRef(false);
  const follow = useEffectEvent(show);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mirror the selection into the address and follow address changes.
  useEffect(() => {
    const current = usePanelStore.getState().selectedId;
    if (current && !readAgentHash()) selectAgent(current);
    const unsubscribe = usePanelStore.subscribe((state, previous) => {
      if (state.selectedId !== previous.selectedId) selectAgent(state.selectedId);
    });
    const onHash = () => follow(readAgentHash(), true);
    window.addEventListener("hashchange", onHash);
    return () => {
      unsubscribe();
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A deep link waits for the first snapshot.
  useEffect(() => {
    if (!ready || !linked || followed.current) return;
    followed.current = true;
    follow(linked, false);
  }, [ready, linked]);
}
