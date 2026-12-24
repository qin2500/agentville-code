/**
 * What the fleet asks of the person: agents paused before an outage that seems over, or agents that
 * ran when the computer restarted. The village's top bar shows it, and a notice on other pages.
 */
import { useGT } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";

import { villageStore } from "../village/store";
import { api } from "./api";

const useNudge = create(() => ({
  online: 0,
  dismissed: localStorage.getItem("agentville.fleet.nudge"),
}));

export function useFleetNudge() {
  const gt = useGT();
  const { snapshot, updatedAt } = useSyncExternalStore(
    villageStore.subscribe,
    villageStore.getState,
  );
  const { online, dismissed } = useNudge();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Listen for reconnects while something shows the fleet's state.
  useEffect(() => {
    const onOnline = () => useNudge.setState({ online: Date.now() });
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);
  const { pending, restore } = snapshot?.fleet ?? {};
  if (
    pending &&
    dismissed !== String(pending.at) &&
    (pending.kind === "reboot"
      ? pending.rebootDetected
      : online > pending.at || (updatedAt ?? 0) - pending.at > 120000)
  )
    return {
      kind: "resume" as const,
      id: `resume:${pending.at}`,
      text: `${gt`Agents paused`} (${pending.ids.length})`,
      dismiss: async () => {
        const at = String(pending.at);
        useNudge.setState({ dismissed: at });
        localStorage.setItem("agentville.fleet.nudge", at);
      },
    };
  const lost = (restore?.lost ?? 0) + (restore?.sessions ?? 0);
  if (!lost || restore?.dismissed) return null;
  return {
    kind: "restore" as const,
    id: `restore:${restore?.at}`,
    text:
      lost === 1
        ? gt`Your Mac restarted: 1 agent was running.`
        : gt`Your Mac restarted: ${{ count: lost }} agents were running.`,
    dismiss: async () => {
      await api("restore/dismiss", {});
    },
  };
}
