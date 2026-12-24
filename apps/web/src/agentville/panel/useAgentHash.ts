/** `#agent=<id>` in the address: written on every selection, and followed when the page opens. */
import type { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { onAgentHash, onVillage, readAgentHash, routeIsInHash, selectAgent } from "../address";
import { usePanelStore } from "./panelStore";

/**
 * The agent the page opens on. The desktop app starts without an address, so there the last
 * selection stands in for it.
 */
export const openedAgent = () =>
  readAgentHash() ?? (routeIsInHash() ? usePanelStore.getState().lastAgentId : null);

export function useAgentHash(
  ready: boolean,
  /** `changed`: the address changed while the page was open, rather than being opened with it. */
  show: (id: string | null, changed: boolean) => void,
): void {
  // Read once, before anything can rewrite the address.
  const [linked] = useState(openedAgent);
  const followed = useRef(false);
  const follow = useEffectEvent(show);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mirror the selection into the address and follow address changes.
  useEffect(() => {
    const current = usePanelStore.getState().selectedId;
    if (current && !readAgentHash()) selectAgent(current);
    const unsubscribe = usePanelStore.subscribe((state, previous) => {
      if (state.selectedId !== previous.selectedId) selectAgent(state.selectedId);
    });
    const listeners = new AbortController();
    onAgentHash(() => follow(readAgentHash(), true), listeners.signal);
    return () => {
      unsubscribe();
      listeners.abort();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A deep link waits for the first snapshot.
  useEffect(() => {
    if (!ready || !linked || followed.current) return;
    followed.current = true;
    follow(linked, false);
  }, [ready, linked]);
}

let arriving = false;

/** Whether `goToAgent` is opening the page. Its event comes before a village that still loads. */
export const isArriving = () => arriving;
export function endArrival() {
  arriving = false;
}

/** Opens the village on an agent, from any page. From the village itself, Back still leaves it. */
export async function goToAgent(navigate: ReturnType<typeof useNavigate>, id: string) {
  usePanelStore.getState().selectAgent(id);
  const hash = `agent=${encodeURIComponent(id)}`;
  arriving = !onVillage();
  await navigate({ to: "/village", hash, replace: onVillage() });
  // Someone was faster and went elsewhere.
  if (!onVillage()) endArrival();
  // The router changes the address silently; an open village follows this event.
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
