import { createVillage, registerWorlds, webStore } from "@matthxie/switchboard-city";
import { toSnapshot } from "@matthxie/switchboard-city/adapters/agentville";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { T, useGT } from "gt-react";
import mods from "virtual:village-mods";
import { openAgentMenu, openAgentSheet, readAgentHash, selectAgent } from "../menu/events";
import { openAgentNotice, useNoticeStore, visibleSnapshot } from "../notify/noticeStore";
import { stillVillage } from "../prefs";
import { villageStore } from "./store";
import { villageFps, watchVisibility } from "./visibility";
import "./village.css";

registerWorlds(mods);

export function VillageCanvas({ covered = false }: { covered?: boolean }) {
  const gt = useGT();
  const navigate = useNavigate();
  const container = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [still, setStill] = useState(stillVillage);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the imperative canvas, renderer subscriptions and visibility observers until unmount.
  useEffect(() => {
    const root = container.current!;
    const canvas = root.querySelector("canvas")!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fps = () => villageFps(still, motion.matches);

    let selected = readAgentHash();
    let pendingReveal = Boolean(selected);
    let hideQuiet = localStorage.getItem("va.hideQuiet") !== "false";
    const visible = () => !covered && document.visibilityState === "visible" && root.isConnected;
    const village = createVillage(
      {
        visible,
        menu: openAgentMenu,
        select(id, options) {
          pendingReveal = false;
          selectAgent(id);
          selected = id;
          village.setSelected(id, options);
          if (id) openAgentNotice(id);
        },
        showQuiet() {
          hideQuiet = false;
          localStorage.setItem("va.hideQuiet", "false");
          update();
        },
        activate(id) {
          const agent = villageStore.getState().snapshot?.agents.find((item) => item.id === id);
          const target = agent?.t3;
          if (agent?.owner === "t3" && target?.environmentId && target.threadId) {
            void navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId: target.environmentId, threadId: target.threadId },
            });
          } else {
            openAgentSheet(id);
          }
        },
      },
      {
        elements: {
          root,
          canvas,
          labels: root.querySelector<HTMLElement>("[data-village-labels]")!,
          quietNote: root.querySelector<HTMLElement>("[data-village-quiet]")!,
        },
        store: webStore(localStorage),
        world: "agentville.fantasy",
        assetsBase: import.meta.env.BASE_URL + "village-art/",
        fps: fps(),
        moverFps: 0,
      },
    );
    const stop = watchVisibility(root, visible, village);
    const update = () => {
      const { snapshot, error } = villageStore.getState();
      setUnavailable(error !== null);
      if (!snapshot) return;
      village.update(
        toSnapshot(visibleSnapshot(snapshot), {
          selected,
          hideQuiet,
          reduceMotion: fps() === 0,
        }),
      );
      if (pendingReveal && snapshot.agents.some((item) => item.id === selected)) {
        village.setSelected(selected, { pan: true });
        pendingReveal = false;
      }
    };
    function changeMotion() {
      village.setFps(fps());
      update();
    }
    motion.addEventListener("change", changeMotion);
    const unsubscribe = villageStore.subscribe(update);
    const unsubscribeNotices = useNoticeStore.subscribe(update);
    update();
    const reveal = () => {
      selected = readAgentHash();
      pendingReveal = Boolean(selected);
      if (!selected) village.setSelected(null);
      update();
    };
    window.addEventListener("hashchange", reveal);
    window.addEventListener("agentville:reveal", reveal);
    // `describe()` is read-only; browser tests and acceptance runs use it.
    if (import.meta.env.DEV) Object.assign(canvas, { describe: village.describe });
    return () => {
      window.removeEventListener("hashchange", reveal);
      window.removeEventListener("agentville:reveal", reveal);
      unsubscribe();
      unsubscribeNotices();
      stop();
      motion.removeEventListener("change", changeMotion);
      village.destroy();
    };
  }, [navigate, still, covered]);

  return (
    <div ref={container} className="relative min-w-0 flex-1 overflow-hidden">
      <canvas aria-label={gt`Village`} className="absolute inset-0 size-full touch-none" />
      <div data-village-labels className="pointer-events-none absolute inset-0" />
      <div
        hidden
        data-village-quiet
        className="absolute bottom-3 left-3 rounded bg-background p-2 text-xs [&_button]:ml-2 [&_button]:underline"
      />
      <label className="absolute right-3 top-3 flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs">
        <input
          type="checkbox"
          checked={still}
          onChange={(event) => {
            localStorage.setItem("agentville.still", String(event.target.checked));
            setStill(event.target.checked);
          }}
        />
        <T>Still village</T>
      </label>
      {unavailable && (
        <p role="status" className="absolute bottom-3 left-3 rounded bg-background p-2">
          <T>Village unavailable. Retrying…</T>
        </p>
      )}
    </div>
  );
}
