import { createVillage } from "@matthxie/switchboard-city";
import { toSnapshot } from "@matthxie/switchboard-city/adapters/agentville";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { T, useGT } from "gt-react";
import { DockSheet } from "../dock/DockSheet";
import { initialWorld, WorldPicker } from "../worlds/WorldPicker";
import { useTown, TownConflict } from "../worlds/town";
import { stillVillage } from "../prefs";
import { villageStore } from "./store";
import { villageFps, watchVisibility } from "./visibility";
import "./village.css";

export function VillageCanvas({ covered = false }: { covered?: boolean }) {
  const town = useTown();
  const [world, setWorld] = useState(initialWorld);
  const [dock, setDock] = useState<string | null | undefined>(undefined);
  const selectAgent = useRef<(id: string) => void>(null);
  const gt = useGT();
  const navigate = useNavigate();
  const container = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [still, setStill] = useState(stillVillage);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the imperative canvas, renderer subscriptions and visibility observers until unmount.
  useEffect(() => {
    if (!town) return;
    const root = container.current!;
    const canvas = root.querySelector("canvas")!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fps = () => villageFps(still, motion.matches);

    let selected: string | null = null;
    let hideQuiet = localStorage.getItem("va.hideQuiet") !== "false";
    const visible = () =>
      !covered &&
      !root.querySelector("dialog[open]") &&
      document.visibilityState === "visible" &&
      root.isConnected;
    const village = createVillage(
      {
        visible,
        openPanel: setDock,
        select(id, options) {
          selected = id;
          village.setSelected(id, options);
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
        store: town.store,
        world,
        assetsBase: import.meta.env.BASE_URL + "village-art/",
        fps: fps(),
        moverFps: 0,
      },
    );
    selectAgent.current = (id) => {
      selected = id;
      update();
      village.setSelected(id, { pan: true });
    };
    const stop = watchVisibility(root, visible, village);

    const update = () => {
      const { snapshot, error } = villageStore.getState();
      setUnavailable(error !== null);
      if (snapshot)
        village.update(toSnapshot(snapshot, { selected, hideQuiet, reduceMotion: fps() === 0 }));
    };
    function changeMotion() {
      village.setFps(fps());
      update();
    }
    motion.addEventListener("change", changeMotion);
    const unsubscribe = villageStore.subscribe(update);
    update();
    // `describe()` is read-only; browser tests and acceptance runs use it.
    if (import.meta.env.DEV) Object.assign(canvas, { describe: village.describe });
    return () => {
      selectAgent.current = null;
      unsubscribe();
      stop();
      motion.removeEventListener("change", changeMotion);
      village.destroy();
    };
  }, [navigate, still, covered, town, world]);

  return (
    <div ref={container} className="relative min-w-0 flex-1 overflow-hidden">
      <canvas aria-label={gt`Village`} className="absolute inset-0 size-full touch-none" />
      <div data-village-labels className="pointer-events-none absolute inset-0" />
      <div
        hidden
        data-village-quiet
        className="absolute bottom-3 left-3 rounded bg-background p-2 text-xs [&_button]:ml-2 [&_button]:underline"
      />
      <div className="absolute right-3 top-3 flex items-start gap-2">
        <button
          className="rounded-md border bg-background px-3 py-2 text-xs"
          onClick={() => setDock(null)}
        >
          <T>Dock</T>
        </button>
        <WorldPicker world={world} change={setWorld} />
        <label className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs">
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
      </div>
      {town?.sync?.conflicts() && <TownConflict sync={town.sync} />}
      {dock !== undefined && (
        <DockSheet
          href={dock}
          close={() => setDock(undefined)}
          select={(id) => selectAgent.current?.(id)}
        />
      )}
      {unavailable && (
        <p role="status" className="absolute bottom-3 left-3 rounded bg-background p-2">
          <T>Village unavailable. Retrying…</T>
        </p>
      )}
    </div>
  );
}
