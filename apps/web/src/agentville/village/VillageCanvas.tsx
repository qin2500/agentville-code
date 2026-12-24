import type { Agent } from "@t3tools/agentville-client";
import { createVillage, webStore } from "@matthxie/switchboard-city";
import { toSnapshot } from "@matthxie/switchboard-city/adapters/agentville";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { T, useGT } from "gt-react";
import { icon } from "../../../../../packages/agentville-engine/upstream/web/src/ui.js";
import { observeResize } from "../../lib/observeResize";
import { DockSheet } from "../dock/DockSheet";
import { activateAgent, switchOpenTerminal } from "../menu/activate";
import { useEngineProblem } from "../notices/engineProblem";
import { endArrival, isArriving, openedAgent } from "../panel/useAgentHash";
import { OPEN_DIALOG, OWNS_KEYS } from "../panel/usePanelKeys";
import { onAgentHash, readAgentHash, selectAgent } from "../address";
import { openAgentMenu } from "../menu/events";
import { openAgentNotice, useNoticeStore, visibleSnapshot } from "../notify/noticeStore";
import { initialWorld, WorldPicker } from "../worlds/WorldPicker";
import { useTown, TownConflict } from "../worlds/town";
import { stillVillage } from "../prefs";
import { PeekColumn } from "./PeekColumn";
import { usePeekStore } from "./peekStore";
import { keepFirstClick } from "./doubleClick";
import { loadPlan, villageStore } from "./store";
import { villageFps, watchVisibility } from "./visibility";
import "./village.css";

// PANEL-A is optional in builds with only the village route.
type PanelState = {
  selectedId: string | null;
  panelMode: string;
  makeRoom: (() => void) | null;
  filters: { showHidden: boolean };
  selectAgent(id: string | null): void;
  revealAgent(id: string, agents: ReadonlyArray<Agent>): void;
  setPanelMode(mode: "docked" | "collapsed"): void;
};
const [panel] = Object.values(
  import.meta.glob<{
    getState(): PanelState;
    subscribe(listener: (state: PanelState, previous: PanelState) => void): () => void;
  }>("../panel/panelStore.ts", { eager: true, import: "usePanelStore" }),
);
type Props = { covered?: boolean; peek?: boolean };

export function VillageCanvas({ covered = false, peek = false }: Props) {
  // The canvas mounts at once; the renderer waits for the saved plan, which it reads only once.
  // With layout sync on, useTown hydrates and mirrors the plan itself.
  const [ready, setReady] = useState(() => webStore(localStorage).get("va.planSync") === true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch the saved plan before the first renderer.
  useEffect(() => {
    if (ready) return;
    const controller = new AbortController();
    void loadPlan(controller.signal).then(() => {
      if (!controller.signal.aborted) setReady(true);
    });
    return () => controller.abort();
  }, [ready]);
  const { town, conflict } = useTown();
  const [world, setWorld] = useState(initialWorld);
  const [dock, setDock] = useState<string | null | undefined>(undefined);
  const pickFromDock = useRef<(id: string) => void>(null);
  const gt = useGT();
  const navigate = useNavigate();
  // State, not a ref: moving into or out of the portal mounts a new node, which needs a new village.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const problem = useEngineProblem(unavailable);
  const controls = useRef<ReturnType<typeof createVillage> | null>(null);
  // A link to an agent or "Show in village" asks for a flight, and the camera has not left yet. A
  // ref: from the full panel the ask comes to a village that a new one, laid out in the room made
  // for it, replaces.
  const [linked] = useState(() => {
    const id = peek ? null : openedAgent();
    // Coming back to the village with this agent still selected keeps the camera where it was.
    return id !== null && id !== panel?.getState().selectedId;
  });
  const flight = useRef(linked);
  // The page was opened to show an agent. Kept here, so it is forgotten with the page.
  const arrived = useRef(!peek && isArriving());
  const [zen, setZen] = useState(false);
  const { open: column, setOpen: setColumn } = usePeekStore();
  const [empty, setEmpty] = useState(false);
  const [bubbles, setBubbles] = useState(() => localStorage.getItem("va.bubbles") !== "0");
  const [still, setStill] = useState(stillVillage);

  const obscured = !peek && covered;
  const paused = obscured && !column && !zen;
  const isPeek = peek || (obscured && column && !zen);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the imperative canvas, renderer subscriptions and visibility observers until unmount.
  useEffect(() => {
    if (!peek) endArrival();
    if (!town || !root || !ready) return;
    const canvas = root.querySelector("canvas")!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fps = () => villageFps(still, motion.matches, isPeek);

    let selected = peek ? null : (panel?.getState().selectedId ?? readAgentHash());
    let pendingSelect = Boolean(selected);
    let showHidden = panel?.getState().filters.showHidden ?? false;
    let laidOut = false;
    let flyingTo: ReturnType<typeof village.camera> | null = null;
    let landing = false;
    let hideQuiet = localStorage.getItem("va.hideQuiet") !== "false";
    const visible = () =>
      !paused &&
      !root.querySelector("dialog[open]") &&
      document.visibilityState === "visible" &&
      root.isConnected;
    /**
     * A flight to an agent counts like a zoom by hand once it has landed: another size of the
     * village, such as beside a terminal, then keeps the agent in the middle.
     */
    function look(id: string | null, options?: { pan?: boolean }) {
      const from = village.camera();
      village.setSelected(id, options);
      const to = village.camera();
      if (to.x !== from.x || to.y !== from.y || to.z !== from.z) flyingTo = to;
    }
    function land() {
      landing = true;
      if (flyingTo) village.setCamera(flyingTo);
      landing = false;
      flyingTo = null;
    }
    function select(id: string | null, options?: { pan?: boolean }) {
      pendingSelect = false;
      flight.current = false;
      selected = id;
      look(id, options);
      if (peek) return;
      selectAgent(id);
      panel?.getState().selectAgent(id);
      if (!id) return;
      openAgentNotice(id);
      const agents = villageStore.getState().snapshot?.agents ?? [];
      panel?.getState().revealAgent(id, agents);
      const agent = agents.find((item) => item.id === id);
      if (agent) switchOpenTerminal(agent);
    }
    /** A list that was put away opens for it, except where it would cover the village. */
    function pick(id: string | null, options?: { pan?: boolean }) {
      select(id, options);
      const list = panel?.getState();
      if (!id || peek || list?.panelMode !== "collapsed" || window.innerWidth <= 900) return;
      // A browser panel that leaves no room for the list was opened by hand, so it stays.
      if (!list.makeRoom) list.setPanelMode("docked");
    }
    function activate(id: string, at: { x: number; y: number }) {
      const agent = villageStore.getState().snapshot?.agents.find((item) => item.id === id);
      if (!agent) return;
      activateAgent(
        agent,
        at,
        (params) => void navigate({ to: "/$environmentId/$threadId", params }),
      );
    }
    const listeners = new AbortController();
    const village = createVillage(
      {
        ...keepFirstClick(canvas, { select: pick, activate }, listeners.signal),
        visible,
        menu: openAgentMenu,
        openPanel: (href = null) => setDock(href),
        // After each frame. The village fits the whole island when it is built and whenever its size
        // changes, so a camera sent off before both is called back.
        render() {
          if (flyingTo) {
            const { x, y, z } = village.camera();
            const { camera } = village.describe();
            // The user has moved it elsewhere since.
            if (x !== flyingTo.x || y !== flyingTo.y || z !== flyingTo.z) flyingTo = null;
            else if (Math.hypot(camera.x - x, camera.y - y) < 0.1) queueMicrotask(land);
          }
          if (!flight.current || !laidOut) return;
          if (!villageStore.getState().snapshot?.agents.some((item) => item.id === selected))
            return;
          flight.current = false;
          queueMicrotask(() => look(selected, { pan: true }));
        },
        showQuiet() {
          localStorage.setItem("va.hideQuiet", "false");
          window.dispatchEvent(new Event("agentville:hide-quiet"));
        },
      },
      {
        elements: {
          root,
          canvas,
          labels: root.querySelector<HTMLElement>("[data-village-labels]")!,
          quietNote: root.querySelector<HTMLElement>("[data-village-quiet]")!,
        },
        store: {
          ...town.store,
          // `setCamera` saves the view, but only one set by hand is for the next visit.
          set(key: string, value: unknown) {
            if (!landing) town.store.set(key, value);
          },
        },
        world,
        icon,
        assetsBase: import.meta.env.BASE_URL + "village-art/",
        fps: fps(),
        moverFps: 0,
      },
    );
    const stopLayout = observeResize(root, () => {
      laidOut = true;
      // It has just fitted the island.
      land();
    });
    controls.current = village;
    village.setBubbles(localStorage.getItem("va.bubbles") !== "0");
    pickFromDock.current = (id) => {
      // Redraw first so a hidden or quiet agent exists before the camera pans to it.
      selected = id;
      update();
      select(id, { pan: true });
    };
    const stop = watchVisibility(root, visible, village);

    const update = () => {
      const { snapshot, error } = villageStore.getState();
      setUnavailable(error !== null);
      if (!snapshot) return;
      setEmpty(snapshot.agents.length === 0);
      village.update(
        toSnapshot(visibleSnapshot(snapshot), {
          selected,
          showHidden,
          hideQuiet,
          reduceMotion: fps() === 0,
        }),
      );
      if (pendingSelect && snapshot.agents.some((item) => item.id === selected)) {
        village.setSelected(selected, { pan: false });
        pendingSelect = false;
      }
    };
    function changeMotion() {
      village.setFps(fps());
      update();
    }
    function reveal() {
      arrived.current = false;
      const id = readAgentHash();
      const { snapshot } = villageStore.getState();
      selected = !snapshot || snapshot.agents.some((item) => item.id === id) ? id : null;
      pendingSelect = Boolean(selected);
      // "Show in village" from the full panel makes room for the village, as in Agentville.
      // Select first: the panel's listener would otherwise put its old selection back.
      const revealed = selected;
      panel?.getState().selectAgent(revealed);
      if (revealed && obscured)
        panel?.getState().setPanelMode(window.innerWidth <= 900 ? "collapsed" : "docked");
      flight.current = Boolean(selected);
      if (!selected) village.setSelected(null);
      update();
    }
    function clearTags() {
      village.showAllTags(false);
    }
    /** Over the panel the zoom keys belong to the list and the tree's own zoom. */
    function overPanel(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : null;
      return /^[0-9=+-]$/.test(event.key) && !!target?.closest("[data-av-panel]");
    }
    function hideQuietChanged() {
      hideQuiet = localStorage.getItem("va.hideQuiet") !== "false";
      update();
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Alt" && event.type === "keyup") return clearTags();
      const labels = event.key.toLowerCase() === "b";
      if (
        // The full panel hides the village, but B still sets its labels.
        (!visible() && !labels) ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        document.querySelector(OPEN_DIALOG) ||
        (event.target instanceof Element && event.target.closest(OWNS_KEYS))
      )
        return;
      if (event.key === "Alt" && !event.repeat) village.showAllTags(true);
      if (event.altKey || event.type !== "keydown" || overPanel(event)) return;
      if (labels && !event.repeat) setBubbles((on) => !on);
      else if (/^[0-9=+-]$/.test(event.key)) village.key(event.key);
      else return;
      event.preventDefault();
    }
    const options = { signal: listeners.signal };
    if (!peek) {
      window.addEventListener("agentville:reveal", reveal, options);
      onAgentHash(reveal, listeners.signal);
      window.addEventListener("keydown", key, options);
      window.addEventListener("keyup", key, options);
      window.addEventListener("blur", clearTags, options);
    }
    // The chat's peek has a "Show" link of its own, so every village listens.
    window.addEventListener("agentville:hide-quiet", hideQuietChanged, options);
    motion.addEventListener("change", changeMotion);
    const stopPanel = peek
      ? undefined
      : panel?.subscribe((state, previous) => {
          if (selected === state.selectedId && showHidden === state.filters.showHidden) return;
          // Until the panel has followed the address, its empty selection says nothing.
          if (state.selectedId === previous.selectedId && showHidden === state.filters.showHidden)
            return;
          if (selected !== state.selectedId) flight.current = false;
          selected = state.selectedId;
          showHidden = state.filters.showHidden;
          update();
          look(selected);
        });
    const unsubscribe = villageStore.subscribe(update);
    const unsubscribeNotices = useNoticeStore.subscribe(update);
    update();
    if (arrived.current) reveal();
    // `describe()` is read-only; browser tests and acceptance runs use it.
    if (import.meta.env.DEV) {
      const { describe, debug } = village as typeof village & { debug?: () => unknown };
      Object.assign(canvas, { describe, debug });
    }
    return () => {
      pickFromDock.current = null;
      controls.current = null;
      listeners.abort();
      stopLayout();
      stopPanel?.();
      unsubscribe();
      unsubscribeNotices();
      stop();
      motion.removeEventListener("change", changeMotion);
      village.destroy();
    };
  }, [navigate, still, obscured, paused, isPeek, peek, root, town, world, ready]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One window listener while only the village shows.
  useEffect(() => {
    if (!zen) return;
    // Capture, so the panel and the peek column never act on the same press. An open dialog or
    // menu closes itself first.
    const leave = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(`${OPEN_DIALOG}, [role=menu]`)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setZen(false);
    };
    window.addEventListener("keydown", leave, true);
    return () => window.removeEventListener("keydown", leave, true);
  }, [zen]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the imperative overlay in sync with both the button and B.
  useEffect(() => {
    controls.current?.setBubbles(bubbles);
    localStorage.setItem("va.bubbles", bubbles ? "1" : "0");
  }, [bubbles]);

  const townNotice = conflict && town?.sync && (
    <TownConflict sync={town.sync} beforeKeep={() => controls.current?.saveLayout()} />
  );
  const content = (
    <>
      {/* The full panel hides the village, so the choice sits over the panel instead. */}
      {paused && townNotice}
      <div
        ref={setRoot}
        data-village=""
        data-zen={zen}
        className={
          zen
            ? "fixed inset-0 z-50 bg-background overflow-hidden"
            : paused
              ? "hidden"
              : "relative min-h-0 min-w-0 flex-1 overflow-hidden"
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
          <div className="absolute right-3 top-3 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs [&_button]:px-1">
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
            <button
              type="button"
              aria-pressed={bubbles}
              className="rounded text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
              onClick={() => setBubbles(!bubbles)}
            >
              <T>Labels</T>
            </button>
            <button type="button" aria-pressed={zen} onClick={() => setZen(!zen)}>
              {zen ? <T>Exit village only</T> : <T>Village only</T>}
            </button>
            {!isPeek && (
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
        {empty && (
          <p className="pointer-events-none absolute top-1/2 left-1/2 w-[min(420px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 rounded-md border bg-card px-4 py-3 text-center text-muted-foreground text-sm">
            <b className="block text-foreground">
              <T>No agents found yet.</T>
            </b>
            <T>
              Agentville reads Claude Code sessions from <code>~/.claude</code> and Codex sessions
              from <code>~/.codex</code>. Start a session and its villager moves in within a few
              seconds.
            </T>
          </p>
        )}
        {!paused && townNotice}
        {dock !== undefined && (
          <DockSheet
            href={dock}
            close={() => setDock(undefined)}
            select={(id) => pickFromDock.current?.(id)}
          />
        )}
        {unavailable && (
          <p role="status" className="absolute bottom-3 left-3 rounded bg-background p-2">
            {problem ? (
              <>
                {problem.title} {problem.step}
              </>
            ) : (
              <T>Village unavailable. Retrying…</T>
            )}
          </p>
        )}
      </div>
    </>
  );
  // The full panel hides the route's canvas wrapper: the peek column shows the village beside it.
  // Closed, it waits hidden; the top bar's toggle (registry/topbar) opens it.
  if (!obscured || !column) return content;
  return (
    <PeekColumn
      raised={zen}
      close={() => {
        setColumn(false);
        // Hand the keyboard back to the toggle that opened the peek.
        document
          .querySelector<HTMLElement>("[data-village-peek-toggle]")
          ?.focus({ preventScroll: true });
      }}
    >
      {content}
    </PeekColumn>
  );
}
