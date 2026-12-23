import { createVillage, webStore } from "@matthxie/switchboard-city";
import { toSnapshot } from "@matthxie/switchboard-city/adapters/agentville";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { T, useGT } from "gt-react";
import { DockSheet } from "../dock/DockSheet";
import { initialWorld, WorldPicker } from "../worlds/WorldPicker";
import { useTown, TownConflict } from "../worlds/town";
import { stillVillage } from "../prefs";
import { loadPlan, villageStore } from "./store";
import { villageFps, watchVisibility } from "./visibility";
import "./village.css";

// PANEL-A is optional in builds with only the village route.
type PanelState = {
  selectedId: string | null;
  filters: { showHidden: boolean };
  selectAgent(id: string | null, notice?: unknown): void;
};
const [panel] = Object.values(
  import.meta.glob<{
    getState(): PanelState;
    subscribe(listener: () => void): () => void;
  }>("../panel/panelStore.ts", { eager: true, import: "usePanelStore" }),
);
const [terminal] = Object.values(
  import.meta.glob<{
    openAgentTerminal(id: string, name?: string): void;
    useTerminalStage: {
      getState(): { agentId: string | null };
      subscribe(listener: () => void): () => void;
    };
  }>("../terminal/store.ts", { eager: true }),
);
const subscribeTerminal = (listener: () => void) =>
  terminal?.useTerminalStage.subscribe(listener) ?? (() => {});
const terminalOpen = () => Boolean(terminal?.useTerminalStage.getState().agentId);

type Props = { covered?: boolean; peek?: boolean };

export function VillageCanvas(props: Props) {
  // With layout sync on, useTown hydrates and mirrors the plan itself.
  const [ready, setReady] = useState(() => webStore(localStorage).get("va.planSync") === true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The renderer reads the plan once, at construction.
  useEffect(() => {
    if (ready) return;
    const controller = new AbortController();
    void loadPlan(controller.signal).then(() => {
      if (!controller.signal.aborted) setReady(true);
    });
    return () => controller.abort();
  }, [ready]);
  return ready ? <Town {...props} /> : null;
}

function selectedAgent() {
  try {
    return location.hash.startsWith("#agent=") ? decodeURIComponent(location.hash.slice(7)) : null;
  } catch {
    return null;
  }
}

function Town({ covered = false, peek = false }: Props) {
  const town = useTown();
  const [world, setWorld] = useState(initialWorld);
  const [dock, setDock] = useState<string | null | undefined>(undefined);
  const selectAgent = useRef<(id: string) => void>(null);
  const gt = useGT();
  const navigate = useNavigate();
  // State, not a ref: moving into or out of the portal mounts a new node, which needs a new village.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const controls = useRef<ReturnType<typeof createVillage> | null>(null);
  const [zen, setZen] = useState(false);
  const [column, setColumn] = useState(false);
  const [bubbles, setBubbles] = useState(() => localStorage.getItem("va.bubbles") !== "0");
  const [still, setStill] = useState(stillVillage);

  const inTerminal = useSyncExternalStore(subscribeTerminal, terminalOpen);
  const obscured = !peek && (covered || inTerminal);
  const paused = obscured && !column && !zen;
  const isPeek = peek || (obscured && column && !zen);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the imperative canvas, renderer subscriptions and visibility observers until unmount.
  useEffect(() => {
    if (!town || !root) return;
    const canvas = root.querySelector("canvas")!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fps = () => villageFps(still, motion.matches, isPeek);

    let selected = peek ? null : (panel?.getState().selectedId ?? selectedAgent());
    let showHidden = panel?.getState().filters.showHidden ?? false;
    let hideQuiet = localStorage.getItem("va.hideQuiet") !== "false";
    const visible = () =>
      !paused &&
      !root.querySelector("dialog[open]") &&
      document.visibilityState === "visible" &&
      root.isConnected;
    function select(id: string | null, options?: { pan?: boolean }) {
      selected = id;
      village.setSelected(id, options);
      if (peek) return;
      const hash = id ? "#agent=" + encodeURIComponent(id) : "";
      history.replaceState(history.state, "", location.pathname + location.search + hash);
      const agent = villageStore.getState().snapshot?.agents.find((item) => item.id === id);
      panel?.getState().selectAgent(id, agent?.notice);
    }
    const village = createVillage(
      {
        visible,
        select,
        menu(id, at) {
          window.dispatchEvent(new CustomEvent("agentville:menu", { detail: { id, at } }));
        },
        openPanel: (href = null) => setDock(href),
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
          } else if (agent && agent.owner !== "t3") {
            if (terminal) terminal.openAgentTerminal(id, agent.name);
            else window.dispatchEvent(new CustomEvent("agentville:menu", { detail: { id } }));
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
        zooms: "fine",
      },
    );
    controls.current = village;
    village.setBubbles(localStorage.getItem("va.bubbles") !== "0");
    selectAgent.current = (id) => {
      // Redraw first so a hidden or quiet agent exists before the camera pans to it.
      selected = id;
      update();
      select(id, { pan: true });
    };
    const stop = watchVisibility(root, visible, village);

    const update = () => {
      const { snapshot, error } = villageStore.getState();
      setUnavailable(error !== null);
      if (snapshot)
        village.update(
          toSnapshot(snapshot, { selected, showHidden, hideQuiet, reduceMotion: fps() === 0 }),
        );
    };
    function changeMotion() {
      village.setFps(fps());
      update();
    }
    function reveal() {
      selected = selectedAgent();
      if (paused) setColumn(true);
      panel?.getState().selectAgent(selected);
      update();
      village.setSelected(selected, { pan: true });
    }
    function clearTags() {
      village.showAllTags(false);
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Alt" && event.type === "keyup") return clearTags();
      if (
        !visible() ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input, textarea, select, [contenteditable=true]"))
      )
        return;
      if (event.key === "Alt" && !event.repeat) village.showAllTags(true);
      if (event.altKey || event.type !== "keydown") return;
      if (event.key.toLowerCase() === "b" && !event.repeat) setBubbles((on) => !on);
      else if (/^[0-9=+-]$/.test(event.key)) village.key(event.key);
      else if (event.key === "Escape" && root?.dataset.dismissible === "true") {
        setZen(false);
        setColumn(false);
      } else return;
      event.preventDefault();
    }
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    if (!peek) {
      window.addEventListener("agentville:reveal", reveal, options);
      window.addEventListener("hashchange", reveal, options);
      window.addEventListener("keydown", key, options);
      window.addEventListener("keyup", key, options);
      window.addEventListener("blur", clearTags, options);
    }
    motion.addEventListener("change", changeMotion);
    const stopPanel = peek
      ? undefined
      : panel?.subscribe(() => {
          const state = panel.getState();
          if (selected === state.selectedId && showHidden === state.filters.showHidden) return;
          selected = state.selectedId;
          showHidden = state.filters.showHidden;
          update();
          village.setSelected(selected);
        });
    const unsubscribe = villageStore.subscribe(update);
    update();
    if (selected) village.setSelected(selected, { pan: false });
    // `describe()` is read-only; browser tests and acceptance runs use it.
    if (import.meta.env.DEV) Object.assign(canvas, { describe: village.describe });
    return () => {
      selectAgent.current = null;
      controls.current = null;
      listeners.abort();
      stopPanel?.();
      unsubscribe();
      stop();
      motion.removeEventListener("change", changeMotion);
      village.destroy();
    };
  }, [navigate, still, paused, isPeek, peek, root, town, world]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the imperative overlay in sync with both the button and B.
  useEffect(() => {
    controls.current?.setBubbles(bubbles);
    localStorage.setItem("va.bubbles", bubbles ? "1" : "0");
  }, [bubbles]);

  const content = (
    <>
      {paused && (
        <button
          type="button"
          className="fixed right-3 top-14 z-40 rounded-md border bg-background px-3 py-2 text-xs"
          onClick={() => setColumn(true)}
        >
          <T>Peek at the village</T>
        </button>
      )}
      <div
        ref={setRoot}
        data-dismissible={zen || column}
        className={
          zen
            ? "fixed inset-0 z-50 bg-background overflow-hidden"
            : paused
              ? "hidden"
              : isPeek && !peek
                ? "fixed right-0 top-11 bottom-0 z-40 w-96 min-w-64 max-w-[60%] resize-x overflow-hidden border-l bg-background"
                : "relative min-w-0 flex-1 overflow-hidden"
        }
      >
        <canvas
          tabIndex={0}
          aria-label={gt`Village`}
          className="absolute inset-0 size-full touch-none"
        />
        <div data-village-labels className="pointer-events-none absolute inset-0" />
        <div
          hidden
          data-village-quiet
          className="absolute bottom-3 left-3 rounded bg-background p-2 text-xs [&_button]:ml-2 [&_button]:underline"
        />
        {!peek && (
          <div className="absolute right-3 top-3 flex flex-wrap items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs [&_button]:px-1">
            <button
              type="button"
              aria-label={gt`Zoom out`}
              onClick={() => controls.current?.key("-")}
            >
              −
            </button>
            <button
              type="button"
              aria-label={gt`Recenter`}
              onClick={() => controls.current?.key("0")}
            >
              ⌂
            </button>
            <button
              type="button"
              aria-label={gt`Zoom in`}
              onClick={() => controls.current?.key("+")}
            >
              +
            </button>
            <button type="button" onClick={() => setDock(null)}>
              <T>Dock</T>
            </button>
            <WorldPicker world={world} change={setWorld} />
            <button type="button" aria-pressed={bubbles} onClick={() => setBubbles(!bubbles)}>
              <T>Labels</T>
            </button>
            <button type="button" aria-pressed={zen} onClick={() => setZen(!zen)}>
              {zen ? <T>Exit village only</T> : <T>Village only</T>}
            </button>
            {isPeek ? (
              <button type="button" onClick={() => setColumn(false)}>
                <T>Close</T>
              </button>
            ) : (
              <label className="flex items-center gap-2">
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
            )}
          </div>
        )}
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
    </>
  );
  // The full panel hides the route's canvas wrapper.
  return obscured ? createPortal(content, document.body) : content;
}
