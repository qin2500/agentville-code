/**
 * "Ask first": an agent that is out of usage goes on with another provider once the person says so.
 * One notice for all that wait, on whatever page; the Providers button counts them after that.
 */
import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";
import { useEffect, useRef } from "react";
import { create } from "zustand";

import { toastManager } from "../../components/ui/toast";
import { useStableCallback } from "../../hooks/useStableCallback";
import { request } from "../providers/api";
import { openSurface } from "../settings/surfaces";
import { villageStore } from "../village/store";
import { Handoffs, waitsForAnswer } from "./model";

/** The batches that were told, so that a reload does not tell them again. */
const TOLD = "agentville.handoffs.told";

export const useHandoffs = create<{ records?: typeof Handoffs.Type.handoffs }>(() => ({}));

export const useWaitingCount = () =>
  useHandoffs(({ records }) => records?.filter(waitsForAnswer).length ?? 0);

export function useWaitingText() {
  const gt = useGT();
  const count = useWaitingCount();
  return gt`${plural({ count }, { one: part`${{ count }} handoff waits for your answer`, other: part`${{ count }} handoffs wait for your answer` })}`;
}

let latest = 0;
export async function loadHandoffs(signal?: AbortSignal) {
  const turn = ++latest;
  const { handoffs } = await request("handoffs", Handoffs, signal);
  // The answer to a later question may have come first.
  if (turn === latest) useHandoffs.setState({ records: handoffs });
}

/** The agents carry their handoff and when it last changed, so a change is worth another look. */
function followAgents() {
  let seen: string | undefined;
  const look = () => {
    const { snapshot } = villageStore.getState();
    if (!snapshot) return;
    const now = snapshot.agents
      .flatMap(({ handoff }) => (handoff ? handoff.id + handoff.at : []))
      .join();
    if (now === seen) return;
    seen = now;
    // Without an answer the next snapshot asks again.
    loadHandoffs().catch(() => (seen = undefined));
  };
  look();
  return villageStore.subscribe(look);
}

export function useHandoffNotice() {
  const gt = useGT();
  const navigate = useNavigate();
  const toast = useRef<string | null>(null);
  const count = useWaitingCount();
  const batches = useHandoffs(({ records }) =>
    [...new Set(records?.filter(waitsForAnswer).map(({ episode }) => episode))].join(" "),
  );
  const title = useWaitingText();
  const show = useStableCallback(() => {
    if (toast.current) toastManager.close(toast.current);
    void navigate({ to: "/village" })
      .then(() => openSurface('[data-agentville-open="providers"]'))
      .catch(() => undefined);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the handoffs again when the engine's agents say that one changed
  useEffect(followAgents, []);

  const tell = useStableCallback(() => {
    if (!count) {
      if (toast.current) toastManager.close(toast.current);
      return;
    }
    const told = localStorage.getItem(TOLD)?.split(" ") ?? [];
    const fresh = batches.split(" ").filter((batch) => !told.includes(batch));
    if (fresh.length) localStorage.setItem(TOLD, [...told, ...fresh].slice(-20).join(" "));
    if (toast.current) {
      toastManager.update(toast.current, { title });
    } else if (fresh.length) {
      const id = toastManager.add({
        type: "warning",
        title,
        description: gt`These agents are out of usage. Those you approve go on with another provider.`,
        timeout: 0,
        actionProps: { children: gt`Show`, onClick: show },
        onClose: () => {
          if (toast.current === id) toast.current = null;
        },
      });
      toast.current = id;
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the toast lives outside React and follows the count
  useEffect(tell, [batches, count, tell]);
}
