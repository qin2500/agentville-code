import type { Agent, AgentsState, AgentsStore } from "@t3tools/agentville-client";
import { createContext, useContext, useSyncExternalStore } from "react";
import { create } from "zustand";
import { villageStore } from "../village/store";
import {
  viewsFrom,
  type BucketFilter,
  type PanelMode,
  type PanelView,
  type PanelViews,
} from "./model";
import { matchesFilters, SOLO_OPEN_KEY, type PanelFilters } from "./teamLayout";

const PANEL_KEY = "va.panel";
const PANEL_W_KEY = "va.panelW";
const VIEW_KEY = "va.view";
const DENSITY_KEY = "va.density";
const TEAM_OPEN_KEY = "va.teamOpen";
const TEAM_OPEN_MAX = 500;
const AGENT_KEY = "agentville.agent";

function readStorage<T>(key: string, fallback: T): T {
  if (typeof localStorage === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Blocked or private storage: keep state in memory.
  }
}

function readInitialPanelMode(): PanelMode {
  const saved = readStorage<unknown>(PANEL_KEY, null);
  return saved === "docked" || saved === "collapsed" || saved === "full" ? saved : "full";
}

function readInitialPanelWidth(): number | null {
  const saved = readStorage<unknown>(PANEL_W_KEY, null);
  return typeof saved === "number" && Number.isFinite(saved) && saved >= 220 ? saved : null;
}

function readInitialTeamOpen(): string[] {
  const saved = readStorage<unknown>(TEAM_OPEN_KEY, []);
  return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : [];
}

function readLastAgent(): string | null {
  const saved = readStorage<unknown>(AGENT_KEY, null);
  return typeof saved === "string" ? saved : null;
}

export type ActivePopover = "filters" | "hidden" | "warnings" | null;

export interface PanelStoreState {
  panelMode: PanelMode;
  panelWidth: number | null;
  views: PanelViews;
  compact: boolean;
  query: string;
  filters: PanelFilters;
  selectedId: string | null;
  /** The agent selected when the app was last open, until this page selects or lets go of one. */
  lastAgentId: string | null;
  /** The selected agent, until the list on screen has scrolled to it: see `revealAgent`. */
  revealId: string | null;
  teamOpen: ReadonlyArray<string>;
  unrevealed: ReadonlyArray<string>;
  revealKey: string;
  restExpanded: ReadonlyArray<string>;
  activePopover: ActivePopover;
  liveAnnouncement: string;
  toast: {
    readonly text: string;
    readonly actionLabel?: string;
    readonly onAction?: () => void;
  } | null;

  /** Puts the browser panel away; set while it leaves no room for the list beside the village. */
  makeRoom: (() => void) | null;

  setPanelMode: (mode: PanelMode) => void;
  toggleFull: () => void;
  setPanelWidth: (width: number | null, persist?: boolean) => void;
  setView: (view: PanelView) => void;
  setCompact: (compact: boolean) => void;
  setQuery: (query: string) => void;
  toggleBucketFilter: (bucket: BucketFilter) => void;
  toggleFilterItem: (group: "projects" | "harness" | "roles", value: string) => void;
  clearFilter: (
    group: "bucket" | "projects" | "harness" | "roles" | "hidden" | "query",
    value?: string,
  ) => void;
  clearAllFilters: () => void;
  setShowHidden: (showHidden: boolean) => void;
  selectAgent: (id: string | null) => void;
  /** For an agent selected outside the list: puts aside what hides it there, and scrolls to it. */
  revealAgent: (id: string, agents: ReadonlyArray<Agent>) => void;
  endReveal: () => void;
  toggleTeamOpen: (id: string, isCurrentlyOpen: boolean, isRevealed: boolean) => void;
  expandAllTeams: (teamIds: ReadonlyArray<string>) => void;
  collapseAllTeams: (revealedIds: ReadonlyArray<string>, isFilteringNow: boolean) => void;
  syncRevealKey: (key: string) => void;
  expandResting: (id: string) => void;
  setActivePopover: (popover: ActivePopover) => void;
  announce: (text: string) => void;
  showToast: (text: string, action?: { readonly label: string; readonly run: () => void }) => void;
  dismissToast: () => void;
  hydrateFromStorage: () => void;
}

const EMPTY_FILTERS: PanelFilters = {
  projects: [],
  harness: [],
  roles: [],
  bucket: null,
  showHidden: false,
};

function makeInitialData() {
  return {
    panelMode: readInitialPanelMode(),
    panelWidth: readInitialPanelWidth(),
    views: viewsFrom(readStorage<unknown>(VIEW_KEY, null)),
    compact: readStorage<unknown>(DENSITY_KEY, "comfortable") === "compact",
    query: "",
    filters: { ...EMPTY_FILTERS },
    selectedId: null as string | null,
    lastAgentId: readLastAgent(),
    revealId: null as string | null,
    teamOpen: readInitialTeamOpen(),
    unrevealed: [] as string[],
    revealKey: "",
    restExpanded: [] as string[],
    activePopover: null as ActivePopover,
    liveAnnouncement: "",
    toast: null as PanelStoreState["toast"],
    makeRoom: null as PanelStoreState["makeRoom"],
  };
}

export const usePanelStore = create<PanelStoreState>((set, get) => ({
  ...makeInitialData(),

  setPanelMode(mode) {
    const { panelMode, makeRoom } = get();
    // The list was asked for, so now the browser panel gives way.
    if (mode === "docked" && panelMode !== "full") makeRoom?.();
    if (panelMode === mode) return;
    writeStorage(PANEL_KEY, mode);
    set({ panelMode: mode, activePopover: null });
  },

  toggleFull() {
    const next: PanelMode = get().panelMode === "full" ? "docked" : "full";
    writeStorage(PANEL_KEY, next);
    set({ panelMode: next, activePopover: null });
  },

  setPanelWidth(width, persist = true) {
    const rounded = width === null ? null : Math.round(width);
    if (persist && rounded !== null) writeStorage(PANEL_W_KEY, rounded);
    set({ panelWidth: rounded });
  },

  setView(view) {
    const { panelMode, views } = get();
    const key = panelMode === "full" ? "full" : "docked";
    const next: PanelViews = { ...views, [key]: view };
    writeStorage(VIEW_KEY, next);
    set({ views: next });
  },

  setCompact(compact) {
    writeStorage(DENSITY_KEY, compact ? "compact" : "comfortable");
    set({ compact });
  },

  setQuery(query) {
    set({ query });
  },

  toggleBucketFilter(bucket) {
    const state = get();
    const nextBucket = state.filters.bucket === bucket ? null : bucket;
    const nextMode: PanelMode = state.panelMode === "collapsed" ? "docked" : state.panelMode;
    if (nextMode !== state.panelMode) writeStorage(PANEL_KEY, nextMode);
    const viewSlot = nextMode === "full" ? "full" : "docked";
    const nextViews: PanelViews =
      nextBucket && state.views[viewSlot] === "models"
        ? { ...state.views, [viewSlot]: "team" }
        : state.views;
    if (nextViews !== state.views) writeStorage(VIEW_KEY, nextViews);
    set({
      panelMode: nextMode,
      views: nextViews,
      filters: { ...state.filters, bucket: nextBucket },
    });
  },

  toggleFilterItem(group, value) {
    const current = get().filters[group];
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
    set({ filters: { ...get().filters, [group]: next } });
  },

  clearFilter(group, value) {
    const state = get();
    if (group === "query") {
      set({ query: "" });
      return;
    }
    if (group === "bucket") {
      set({ filters: { ...state.filters, bucket: null } });
      return;
    }
    if (group === "hidden") {
      set({ filters: { ...state.filters, showHidden: false } });
      return;
    }
    set({
      filters: {
        ...state.filters,
        [group]: state.filters[group].filter((item) => item !== value),
      },
    });
  },

  clearAllFilters() {
    set({
      filters: {
        ...get().filters,
        projects: [],
        harness: [],
        roles: [],
        bucket: null,
      },
    });
  },

  setShowHidden(showHidden) {
    set({ filters: { ...get().filters, showHidden } });
  },

  selectAgent(selectedId) {
    writeStorage(AGENT_KEY, selectedId);
    const revealId = get().revealId === selectedId ? selectedId : null;
    set({ selectedId, lastAgentId: null, revealId });
  },

  // As legacy `panel.reveal`.
  revealAgent(id, agents) {
    const agent = agents.find((a) => a.id === id);
    if (!agent) return;
    const { query, ...state } = get();
    const filters =
      state.filters.bucket === agent.bucket ? state.filters : { ...state.filters, bucket: null };
    set({ filters, query: matchesFilters(agent, filters, query) ? query : "", revealId: id });
    const parent = agent.bucket === "resting" && agents.find((a) => a.id === agent.parentId);
    if (parent) state.expandResting(parent.id);
  },

  endReveal() {
    set({ revealId: null });
  },

  toggleTeamOpen(id, isCurrentlyOpen, isRevealed) {
    const state = get();
    const open = state.teamOpen.filter((item) => item !== id);
    let unrevealed = state.unrevealed.filter((item) => item !== id);
    if (!isCurrentlyOpen) {
      open.push(id);
    } else if (isRevealed) {
      unrevealed = [...unrevealed, id];
    }
    const trimmed = open.slice(-TEAM_OPEN_MAX);
    writeStorage(TEAM_OPEN_KEY, trimmed);
    set({ teamOpen: trimmed, unrevealed });
  },

  expandAllTeams(teamIds) {
    const merged = [...get().teamOpen.filter((id) => !teamIds.includes(id)), ...teamIds].slice(
      -TEAM_OPEN_MAX,
    );
    writeStorage(TEAM_OPEN_KEY, merged);
    set({ teamOpen: merged, unrevealed: [] });
  },

  collapseAllTeams(revealedIds, isFilteringNow) {
    const soloKept = get().teamOpen.filter((id) => id === SOLO_OPEN_KEY);
    writeStorage(TEAM_OPEN_KEY, soloKept);
    const nextUnrevealed = isFilteringNow
      ? get().unrevealed
      : Array.from(
          new Set([...get().unrevealed, ...revealedIds.filter((id) => id !== SOLO_OPEN_KEY)]),
        );
    set({ teamOpen: soloKept, unrevealed: nextUnrevealed });
  },

  syncRevealKey(key) {
    if (get().revealKey === key) return;
    set({ revealKey: key, unrevealed: [] });
  },

  expandResting(id) {
    const current = get().restExpanded;
    if (current.includes(id)) return;
    set({ restExpanded: [...current, id] });
  },

  setActivePopover(activePopover) {
    set({ activePopover });
  },

  announce(liveAnnouncement) {
    set({ liveAnnouncement });
  },

  showToast(text, action) {
    set({
      toast: {
        text,
        ...(action ? { actionLabel: action.label, onAction: action.run } : {}),
      },
    });
  },

  dismissToast() {
    set({ toast: null });
  },

  hydrateFromStorage() {
    set(makeInitialData());
  },
}));

/** What the panel shows: in a narrow window an open browser panel leaves only the list's rail. */
export const shownPanelMode = (state: Pick<PanelStoreState, "panelMode" | "makeRoom">): PanelMode =>
  state.makeRoom && state.panelMode === "docked" ? "collapsed" : state.panelMode;

export function activePanelView(state: Pick<PanelStoreState, "panelMode" | "views">): PanelView {
  return state.views[state.panelMode === "full" ? "full" : "docked"];
}

export const AgentsStoreContext = createContext<AgentsStore>(villageStore);

/** Subscribes to the single shared agents store without creating any polling of its own. */
export function useAgentsState(): AgentsState {
  const store = useContext(AgentsStoreContext);
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
