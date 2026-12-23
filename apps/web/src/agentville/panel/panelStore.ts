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
import { SOLO_OPEN_KEY, type PanelFilters } from "./teamLayout";

const PANEL_KEY = "va.panel";
const PANEL_W_KEY = "va.panelW";
const VIEW_KEY = "va.view";
const DENSITY_KEY = "va.density";
const TEAM_OPEN_KEY = "va.teamOpen";
const TEAM_OPEN_MAX = 500;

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

export type ActivePopover = "filters" | "hidden" | "warnings" | null;

export interface PanelStoreState {
  panelMode: PanelMode;
  panelWidth: number | null;
  views: PanelViews;
  compact: boolean;
  query: string;
  filters: PanelFilters;
  selectedId: string | null;
  teamOpen: ReadonlyArray<string>;
  unrevealed: ReadonlyArray<string>;
  revealKey: string;
  restExpanded: ReadonlyArray<string>;
  heldNotice: Readonly<Record<string, NonNullable<Agent["notice"]>>>;
  noticeGone: Readonly<Record<string, number>>;
  activePopover: ActivePopover;
  liveAnnouncement: string;
  toast: {
    readonly text: string;
    readonly actionLabel?: string;
    readonly onAction?: () => void;
  } | null;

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
  selectAgent: (id: string | null, notice?: Agent["notice"]) => void;
  toggleTeamOpen: (id: string, isCurrentlyOpen: boolean, isRevealed: boolean) => void;
  expandAllTeams: (teamIds: ReadonlyArray<string>) => void;
  collapseAllTeams: (revealedIds: ReadonlyArray<string>, isFilteringNow: boolean) => void;
  syncRevealKey: (key: string) => void;
  expandResting: (id: string) => void;
  setActivePopover: (popover: ActivePopover) => void;
  announce: (text: string) => void;
  showToast: (text: string, action?: { readonly label: string; readonly run: () => void }) => void;
  dismissToast: () => void;
  reconcileNotices: (agents: ReadonlyArray<Agent>) => void;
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
    teamOpen: readInitialTeamOpen(),
    unrevealed: [] as string[],
    revealKey: "",
    restExpanded: [] as string[],
    heldNotice: {} as Record<string, NonNullable<Agent["notice"]>>,
    noticeGone: {} as Record<string, number>,
    activePopover: null as ActivePopover,
    liveAnnouncement: "",
    toast: null as PanelStoreState["toast"],
  };
}

export const usePanelStore = create<PanelStoreState>((set, get) => ({
  ...makeInitialData(),

  setPanelMode(mode) {
    if (get().panelMode === mode) return;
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

  selectAgent(id, notice) {
    const state = get();
    const nextHeld: Record<string, NonNullable<Agent["notice"]>> = {};
    const nextGone: Record<string, number> = { ...state.noticeGone };
    if (id && notice) {
      nextHeld[id] = notice;
      nextGone[id] = notice.at;
    } else if (id && state.heldNotice[id]) {
      nextHeld[id] = state.heldNotice[id]!;
    }
    set({ selectedId: id, heldNotice: nextHeld, noticeGone: nextGone });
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

  reconcileNotices(agents) {
    const current = get().noticeGone;
    if (Object.keys(current).length === 0) return;
    let changed = false;
    const next: Record<string, number> = { ...current };
    for (const agent of agents) {
      if (!agent.notice && agent.id in next) {
        delete next[agent.id];
        changed = true;
      }
    }
    if (changed) set({ noticeGone: next });
  },

  hydrateFromStorage() {
    set(makeInitialData());
  },
}));

export function activePanelView(state: Pick<PanelStoreState, "panelMode" | "views">): PanelView {
  return state.views[state.panelMode === "full" ? "full" : "docked"];
}

export const AgentsStoreContext = createContext<AgentsStore>(villageStore);

/** Subscribes to the single shared agents store without creating any polling of its own. */
export function useAgentsState(): AgentsState {
  const store = useContext(AgentsStoreContext);
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
