import type { Agent } from "@t3tools/agentville-client";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { flushSync } from "react-dom";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { observeResize } from "~/lib/observeResize";
import { searchConversations, type ConversationSearchResult } from "./api";
import { BUCKET_LABEL, clock, HARNESS_LABEL, ROLE_LABEL, VIEWS, type Bucket } from "./model";
import { keepOpenNotice, maskClearedNotices } from "../notify/notice";
import { activateAgent, openInTerminalApp, switchOpenTerminal } from "../menu/activate";
import { selectAgent as writeSelected } from "../address";
import { openAgentMenu } from "../menu/events";
import { ModelsView } from "../models/ModelsView";
import { useEngineProblem } from "../notices/engineProblem";
import { openAgentNotice, useNoticeStore } from "../notify/noticeStore";
import { openPlainPaneFromList } from "../panes/open";
import { AgentTree } from "../tree/AgentTree";
import { useAgentHash } from "./useAgentHash";
import { usePanelKeys } from "./usePanelKeys";
import { createOrderTracker, mergeHeldOrder } from "./order";
import { FiltersPopover, HiddenAgentsPopover } from "./PanelPopovers";
import { MIN_LIST_W, MIN_TIGHT_LIST_W, MIN_VILLAGE_W } from "../shell/room";
import {
  activePanelView,
  AgentsStoreContext,
  shownPanelMode,
  useAgentsState,
  usePanelStore,
} from "./panelStore";
import { PixelIcon } from "./PixelIcon";
import {
  buildAgentIndex,
  buildDockedTeamModel,
  buildFullTeamSections,
  computeDuplicateLookup,
  computeRevealed,
  computeTeamSets,
  isFiltering,
  matchesFilters,
} from "./teamLayout";
import {
  ConversationSearchSection,
  DockedTeamView,
  FullTeamView,
  handleListKeyDown,
} from "./TeamView";
import "./panel.css";

const DEFAULT_PANEL_W = 400;
/** Where legacy lays the docked panel over the village. */
const NARROW_ROW_W = 900;
const SCROLL_HOLD_MS = 3000;
const SEARCH_DEBOUNCE_MS = 250;
const INTERACTIVE_SELECTOR =
  "button, a, input, select, textarea, label, summary, details, [data-av-row], [data-av-card], [data-av-chip], [data-act], [data-href], [data-open], [data-menu], [role=tree], [role=treegrid]";

const TOOL_BUTTON =
  "cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-0.5 text-xs whitespace-nowrap text-muted-foreground hover:bg-muted/60 hover:text-foreground aria-expanded:bg-muted/60 aria-expanded:text-foreground";

/** The agent whose own row or card this is; null for anything else, a button on a row included. */
const rowAgent = (target: EventTarget) =>
  (target as Element).closest("button, a, [data-agent-id]")?.getAttribute("data-agent-id") ?? null;

/**
 * An opening terminal takes `lost` pixels from the list's lower end. A selected row that was in view
 * stays there, with the least scrolling; one the user has scrolled away from is left alone.
 */
function keepSelectedInView(list: Element, lost: number) {
  const row = list.querySelector(
    '[data-agent-id]:is([aria-current="true"], [aria-selected="true"])',
  );
  // Team scrolls the list itself. Models and Tree have their own scroll port in it.
  const port = row?.closest(".overflow-auto");
  if (!row || !port || lost <= 0) return;
  const { top, height } = row.getBoundingClientRect();
  const from = top - port.getBoundingClientRect().top;
  if (from < port.clientHeight + lost)
    port.scrollTop += Math.max(0, Math.min(from, from + height - port.clientHeight));
}

const panelOrderTracker = createOrderTracker();
const awakeAtTracker = new Map<string, number>();

export function resetPanelTrackers(): void {
  panelOrderTracker.reset();
  awakeAtTracker.clear();
}

export interface AgentvillePanelProps {
  /** Opens a T3-owned agent's thread on double-click. */
  readonly onOpenThread?:
    | ((params: { environmentId: string; threadId: string }) => void)
    | undefined;
  /** Optional callback to trigger an immediate retry when offline. */
  readonly onRetry?: (() => void) | undefined;
}

export function AgentvillePanel({ onOpenThread, onRetry }: AgentvillePanelProps) {
  const gt = useGT();
  const m = useMessages();
  const agentsStore = useContext(AgentsStoreContext);
  const agentsState = useAgentsState();

  const panelMode = usePanelStore(shownPanelMode);
  const panelWidth = usePanelStore((s) => s.panelWidth);
  const views = usePanelStore((s) => s.views);
  const compact = usePanelStore((s) => s.compact);
  const query = usePanelStore((s) => s.query);
  const filters = usePanelStore((s) => s.filters);
  const selectedId = usePanelStore((s) => s.selectedId);
  const revealId = usePanelStore((s) => s.revealId);
  const teamOpen = usePanelStore((s) => s.teamOpen);
  const unrevealed = usePanelStore((s) => s.unrevealed);
  const storedRevealKey = usePanelStore((s) => s.revealKey);
  const restExpanded = usePanelStore((s) => s.restExpanded);
  const held = useNoticeStore((s) => s.held);
  const cleared = useNoticeStore((s) => s.cleared);
  const activePopover = usePanelStore((s) => s.activePopover);
  const liveAnnouncement = usePanelStore((s) => s.liveAnnouncement);
  const toast = usePanelStore((s) => s.toast);

  const setPanelMode = usePanelStore((s) => s.setPanelMode);
  const toggleFull = usePanelStore((s) => s.toggleFull);
  const setPanelWidth = usePanelStore((s) => s.setPanelWidth);
  const setView = usePanelStore((s) => s.setView);
  const setCompact = usePanelStore((s) => s.setCompact);
  const setQuery = usePanelStore((s) => s.setQuery);
  const toggleBucketFilter = usePanelStore((s) => s.toggleBucketFilter);
  const toggleFilterItem = usePanelStore((s) => s.toggleFilterItem);
  const clearFilter = usePanelStore((s) => s.clearFilter);
  const clearAllFilters = usePanelStore((s) => s.clearAllFilters);
  const setShowHidden = usePanelStore((s) => s.setShowHidden);
  const selectAgent = usePanelStore((s) => s.selectAgent);
  const revealAgent = usePanelStore((s) => s.revealAgent);
  const endReveal = usePanelStore((s) => s.endReveal);
  const toggleTeamOpen = usePanelStore((s) => s.toggleTeamOpen);
  const expandAllTeams = usePanelStore((s) => s.expandAllTeams);
  const collapseAllTeams = usePanelStore((s) => s.collapseAllTeams);
  const syncRevealKey = usePanelStore((s) => s.syncRevealKey);
  const expandResting = usePanelStore((s) => s.expandResting);
  const setActivePopover = usePanelStore((s) => s.setActivePopover);
  const announce = usePanelStore((s) => s.announce);
  const showToast = usePanelStore((s) => s.showToast);
  const dismissToast = usePanelStore((s) => s.dismissToast);

  const panelRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
  const firstClicked = useRef<string | null>(null);
  const lastInputKind = useRef<"mouse" | "kb">("mouse");
  const scrollHoldTimer = useRef<number | undefined>(undefined);
  const dragState = useRef<{ snap: boolean; savedWidth: number | null } | null>(null);
  const prevStalledCount = useRef<number | null>(null);

  const [engaged, setEngaged] = useState(false);
  const [pointerIn, setPointerIn] = useState(false);
  const [kbFocus, setKbFocus] = useState(false);
  const [scrollHeld, setScrollHeld] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [snapToFull, setSnapToFull] = useState(false);
  const [listWidth, setListWidth] = useState(0);
  const [containerWidth, setContainerWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1200,
  );
  const [convSearch, setConvSearch] = useState<ConversationSearchResult | null>(null);
  const [heldKeys, setHeldKeys] = useState<ReadonlyArray<string>>([]);

  const view = activePanelView({ panelMode, views });
  const Tab = view === "models" ? ModelsView : AgentTree;
  const snapshot = agentsState.snapshot;
  const offline = agentsState.error !== null;
  const problem = useEngineProblem(offline);
  const loading = snapshot === null && !offline;
  const serverTime = snapshot?.serverTime ?? agentsState.updatedAt ?? 0;

  const rawAgents = snapshot?.agents ?? [];
  const agentsWithNotices: ReadonlyArray<Agent> = snapshot
    ? keepOpenNotice(maskClearedNotices(snapshot, new Map(cleared)).agents, held, selectedId)
    : rawAgents;

  if (agentsWithNotices.length > 0) {
    panelOrderTracker.observe(agentsWithNotices);
  }

  const index = buildAgentIndex(agentsWithNotices, filters.showHidden);
  const sets = computeTeamSets(index.visible, index.byId, filters, query);
  const currentRevealKey = [
    query,
    filters.projects.join(","),
    filters.harness.join(","),
    filters.roles.join(","),
    filters.bucket ?? "",
    selectedId ?? "",
  ].join("|");
  const revealedSet = computeRevealed(sets, index.byId, filters, query, selectedId);
  const effectiveUnrevealed = new Set(storedRevealKey === currentRevealKey ? unrevealed : []);
  const teamOpenSet = new Set(teamOpen);
  const restExpandedSet = new Set(restExpanded);
  const filteringNow = isFiltering(filters, query);
  const wide = panelMode === "docked" && listWidth >= 600;
  const dupOf = computeDuplicateLookup(index.visible, query, restExpanded.length);

  const isTeamNodeOpen = (id: string) =>
    !effectiveUnrevealed.has(id) && (teamOpenSet.has(id) || revealedSet.has(id));

  const fullSections =
    panelMode === "full" && view === "team"
      ? buildFullTeamSections({
          agents: index.visible,
          byId: index.byId,
          kids: index.kids,
          sets,
          awakeAt: awakeAtTracker,
          now: serverTime,
          rankOf: panelOrderTracker.rank,
          query,
          instructions: snapshot?.instructions,
        })
      : [];

  const dockedModel =
    panelMode !== "full" && view === "team"
      ? buildDockedTeamModel({
          agents: index.visible,
          byId: index.byId,
          kids: index.kids,
          sets,
          teamOpen: teamOpenSet,
          revealed: revealedSet,
          unrevealed: effectiveUnrevealed,
          restExpanded: restExpandedSet,
          rankOf: panelOrderTracker.rank,
          query,
        })
      : null;

  const heldFullSections = engaged
    ? mergeHeldOrder(heldKeys, fullSections, (s) => s.key, true)
    : fullSections;

  const heldDockedSolos =
    dockedModel && engaged
      ? mergeHeldOrder(heldKeys, dockedModel.solos, (s) => s.agent.id, true)
      : (dockedModel?.solos ?? []);

  const effectiveDockedModel = dockedModel ? { ...dockedModel, solos: heldDockedSolos } : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync external container and list widths through observeResize.
  useEffect(() => {
    if (panelMode === "collapsed") return;
    const targets: Element[] = [];
    const listEl = listRef.current;
    const parentEl = panelRef.current?.parentElement ?? null;
    if (listEl) targets.push(listEl);
    if (parentEl) targets.push(parentEl);
    if (targets.length === 0) return;
    let height = 0;
    return observeResize(targets, (entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        if (entry.target === listEl) {
          setListWidth(w);
          keepSelectedInView(listEl, height - entry.contentRect.height);
          height = entry.contentRect.height;
        }
        if (entry.target === parentEl && w > 0) setContainerWidth(w);
      }
    });
  }, [panelMode]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Track window pointer/keyboard listeners and clear the scroll-hold timer on unmount.
  useEffect(() => {
    const onKey = () => {
      lastInputKind.current = "kb";
    };
    const onPointer = () => {
      lastInputKind.current = "mouse";
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.clearTimeout(scrollHoldTimer.current);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounce and abort remote conversation title searches (/api/agentville/search).
  useEffect(() => {
    const trimmed = query.trim().toLowerCase();
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchConversations(trimmed, controller.signal).then((result) => {
        if (!controller.signal.aborted && result) setConvSearch(result);
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A toast goes away by itself; one with an action stays longer.
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(dismissToast, toast.onAction ? 8000 : 6000);
    return () => window.clearTimeout(timer);
  }, [toast, dismissToast]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Dismiss open popovers on outside document clicks or Escape.
  useEffect(() => {
    if (!activePopover) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-av-pop]") || target?.closest("[data-pop-trigger]")) return;
      setActivePopover(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setActivePopover(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [activePopover, setActivePopover]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Announce stalled-count changes to the polite live region and drop cleared notices.
  useEffect(() => {
    if (!snapshot) return;
    const stalled = snapshot.counts.stalled;
    if (prevStalledCount.current !== null && prevStalledCount.current !== stalled) {
      announce(gt`Stalled: ${{ count: stalled }}`);
    }
    prevStalledCount.current = stalled;
  }, [snapshot, announce, gt]);

  const updateEngagement = (nextPointer: boolean, nextKb: boolean, nextScroll: boolean) => {
    const nextEngaged = nextPointer || nextKb || nextScroll;
    if (nextEngaged && !engaged) {
      if (panelMode === "full") {
        setHeldKeys(fullSections.map((s) => s.key));
      } else if (dockedModel) {
        setHeldKeys(dockedModel.solos.map((s) => s.agent.id));
      }
    }
    setEngaged(nextEngaged);
  };

  // What is left for the village. Legacy, with the whole window to itself, leaves it 400 px at
  // 800 px; here the app's sidebar takes its share too, so a narrow row holds the panel back.
  const villageW = containerWidth <= NARROW_ROW_W ? 340 : MIN_VILLAGE_W;
  // The desktop app opens its sidebar at 286 px. Of 800 px that leaves too little for both minimums.
  const minPanelW = Math.max(
    MIN_TIGHT_LIST_W,
    Math.min(MIN_LIST_W, containerWidth - MIN_VILLAGE_W),
  );
  const maxPanelW = Math.max(minPanelW, containerWidth - villageW);
  const clampPanelWidth = (w: number): number =>
    Math.round(Math.max(minPanelW, Math.min(maxPanelW, w)));

  const select = (id: string | null, open = true) => {
    setEngaged(false);
    selectAgent(id);
    if (!id || !open) return;
    openAgentNotice(id);
    const agent = index.byId.get(id);
    if (agent) switchOpenTerminal(agent);
  };

  const handleSelectAgent = (agent: Agent) => select(selectedId === agent.id ? null : agent.id);

  const handleSelectById = (id: string) => {
    if (index.byId.has(id)) select(id);
  };

  // Legacy `app.activate`: select it, then its thread, its terminal, or its menu at the pointer.
  const handleActivate = (agent: Agent, at: { x: number; y: number }) => {
    if (selectedId !== agent.id) select(agent.id);
    activateAgent(agent, at, onOpenThread);
  };

  const handleGoToAgent = (id: string, open = true) => {
    if (!index.byId.has(id)) return;
    select(id, open);
    revealAgent(id, index.visible);
  };

  // Once its row is drawn. The tree scrolls by itself, after opening the way to it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the list to an agent selected elsewhere.
  useLayoutEffect(() => {
    if (!revealId || view === "tree" || panelMode === "collapsed") return;
    listRef.current
      ?.querySelector(`[data-agent-id="${CSS.escape(revealId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
    endReveal();
  }, [revealId, view, panelMode, endReveal]);

  const handleConversationSelect = (id: string) => {
    if (index.byId.has(id)) {
      handleGoToAgent(id);
      return;
    }
    const isHiddenAgent = rawAgents.some((agent) => agent.id === id && agent.hidden);
    showToast(
      isHiddenAgent
        ? gt`That agent is hidden. Turn on “Show hidden agents” in Filters to open it.`
        : gt`That conversation isn't one of the agents in the list (it was folded into a newer copy or can't be read).`,
    );
  };

  const handleToggleOpen = (id: string, currentlyOpen: boolean) => {
    setEngaged(false);
    syncRevealKey(currentRevealKey);
    toggleTeamOpen(id, currentlyOpen, revealedSet.has(id));
  };

  const handleExpandAll = () => {
    setEngaged(false);
    const teamIds = index.visible
      .filter((agent) => (index.kids.get(agent.id)?.length ?? 0) > 0)
      .map((agent) => agent.id);
    expandAllTeams(teamIds);
  };

  const handleCollapseAll = () => {
    setEngaged(false);
    syncRevealKey(currentRevealKey);
    collapseAllTeams([...revealedSet], filteringNow);
  };

  // J / K: the next or previous agent that needs you, in the order the list shows them.
  const jumpStalled = (direction: 1 | -1) => {
    const list = listRef.current;
    const order = new Map(
      [...(list?.querySelectorAll<HTMLElement>("[data-av-row][data-id]") ?? [])].map((row, i) => [
        row.dataset.id!,
        i,
      ]),
    );
    const at = (agent: Agent) => {
      let id: string | null | undefined = agent.id;
      for (let guard = 0; id && guard < 50; guard++) {
        const position = order.get(id);
        if (position !== undefined) return position;
        id = index.byId.get(id)?.parentId;
      }
      return Number.MAX_SAFE_INTEGER;
    };
    const ids = index.visible
      .filter((agent) => agent.bucket === "stalled" && matchesFilters(agent, filters, query))
      .toSorted((a, b) => at(a) - at(b) || panelOrderTracker.byRank(a, b))
      .map((agent) => agent.id);
    if (ids.length === 0) return;
    const focused = list?.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id
      : undefined;
    const current = ids.indexOf(focused ?? selectedId ?? "");
    const next =
      ids[
        current < 0
          ? direction > 0
            ? 0
            : ids.length - 1
          : (current + direction + ids.length) % ids.length
      ]!;
    flushSync(() => handleGoToAgent(next));
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-av-row][data-id="${CSS.escape(next)}"]`,
    );
    row?.focus({ preventScroll: true });
  };

  // The list gives way to the browser panel: a focused row leaves the page, so the button that
  // brings the list back takes the keyboard.
  const focusRail = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The store tells of it while the row is still there.
  useEffect(
    () =>
      usePanelStore.subscribe((state, previous) => {
        if (!state.makeRoom || shownPanelMode(state) !== "collapsed") return;
        if (shownPanelMode(previous) !== "collapsed")
          focusRail.current = Boolean(panelRef.current?.contains(document.activeElement));
      }),
    [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Focus follows once the rail is drawn.
  useLayoutEffect(() => {
    if (panelMode !== "collapsed" || !focusRail.current) return;
    focusRail.current = false;
    panelRef.current?.querySelector<HTMLElement>("#btn-expand")?.focus();
  }, [panelMode]);

  // `#agent=` deep links: the row is selected, unfolded and scrolled to.
  useAgentHash(snapshot !== null, (id, changed) => {
    if (!id || !rawAgents.some((agent) => agent.id === id)) {
      // Written here too: an unknown agent was never selected, so nothing else takes it out.
      writeSelected(null);
      return selectAgent(null);
    }
    // Reloading the page selects the agent again but doesn't count as reading its notice.
    handleGoToAgent(id, changed);
  });

  // O: the focused row's agent, else the selected one, in the machine's terminal app.
  const openFocused = () => {
    const active = document.activeElement;
    const descendant = active?.getAttribute("aria-activedescendant");
    const row = descendant
      ? document.getElementById(descendant)
      : active?.closest<HTMLElement>("[data-agent-id], [data-id]");
    const id = row?.dataset.agentId ?? row?.dataset.id ?? selectedId;
    const agent = id ? index.byId.get(id) : undefined;
    if (!agent) return;
    if (agent.owner === "t3") return handleActivate(agent, { x: 0, y: 0 });
    void openInTerminalApp(agent).then((text) => text && showToast(text));
  };

  usePanelKeys({
    popoverOpen: activePopover !== null,
    onSearch: () => {
      if (panelMode === "collapsed") flushSync(() => setPanelMode("docked"));
      searchRef.current?.focus();
      searchRef.current?.select();
    },
    onCollapseKey: () => setPanelMode(panelMode === "docked" ? "collapsed" : "docked"),
    onToggleFull: toggleFull,
    onOpen: openFocused,
    onNextView: () => setView(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]!),
    onJump: jumpStalled,
    onEscape: () => {
      if (query) setQuery("");
      else if (selectedId) selectAgent(null);
      else if (filters.bucket) clearFilter("bucket");
      else if (panelMode === "full") setPanelMode("docked");
    },
  });

  const trimmedQuery = query.trim().toLowerCase();
  const convHits =
    view === "team" && trimmedQuery.length >= 2 && convSearch && convSearch.q === trimmedQuery
      ? convSearch.results.filter((hit) => {
          const existing = index.byId.get(hit.id);
          return !(existing && matchesFilters(existing, filters, query));
        })
      : [];

  const activeFilterCount =
    filters.projects.length +
    filters.harness.length +
    filters.roles.length +
    (filters.showHidden ? 1 : 0);

  const counts = snapshot?.counts;
  const railBuckets: ReadonlyArray<Bucket> = ["stalled", "waiting", "building"];

  const toastView = toast && (
    <div
      id="toast"
      role="status"
      className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-md border border-border bg-card px-3 py-2 text-xs text-foreground shadow-lg"
    >
      <span>{toast.text}</span>
      {toast.actionLabel && toast.onAction && (
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent p-0 text-foreground underline"
          onClick={() => {
            const fn = toast.onAction;
            dismissToast();
            fn?.();
          }}
        >
          {toast.actionLabel}
        </button>
      )}
      <button
        type="button"
        aria-label={gt`Dismiss notification`}
        className="cursor-pointer border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
        onClick={dismissToast}
      >
        ×
      </button>
    </div>
  );

  if (panelMode === "collapsed") {
    return (
      <aside
        ref={panelRef}
        id="panel"
        data-av-panel="collapsed"
        aria-label={gt`Agents`}
        className="flex w-10 shrink-0 flex-col border-r border-border bg-card"
      >
        <div className="flex flex-col items-center gap-3 py-3 text-xs">
          <button
            type="button"
            id="btn-expand"
            aria-label={gt`Open panel (\\)`}
            className="grid size-7 cursor-pointer place-items-center rounded-md border border-transparent bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            onClick={() => setPanelMode("docked")}
          >
            »
          </button>
          {railBuckets.map((bucket) => {
            const val = loading ? "-" : String(counts?.[bucket] ?? 0);
            return (
              <button
                key={bucket}
                type="button"
                data-bucket={bucket}
                data-av-tone={bucket}
                aria-label={gt`${{ count: val }} ${{ bucket: m(BUCKET_LABEL[bucket]) }}`}
                className="flex h-auto w-7 cursor-pointer flex-col items-center gap-0.5 rounded-md border border-transparent bg-transparent py-0.5 hover:bg-muted/60"
                onClick={() => toggleBucketFilter(bucket)}
              >
                <PixelIcon name={bucket} />
                <b className="tabular-nums text-foreground">{val}</b>
              </button>
            );
          })}
        </div>
        {toastView}
        <div className="sr-only" id="live" aria-live="polite">
          {liveAnnouncement}
        </div>
      </aside>
    );
  }

  const effectiveWidth =
    panelMode === "docked" ? clampPanelWidth(panelWidth || DEFAULT_PANEL_W) : undefined;
  const panelStyle = (panelMode === "docked" ? { width: `${effectiveWidth}px` } : undefined) as
    | CSSProperties
    | undefined;

  const hasMatches = sets.match.size > 0;
  const full = panelMode === "full";
  const sources = snapshot?.sources ?? {};
  const claudeStatus =
    "claude" in sources ? (sources.claude ? gt`: found, no sessions yet` : gt`: not found`) : "";
  const codexStatus =
    "codex" in sources ? (sources.codex ? gt`: found, no sessions yet` : gt`: not found`) : "";

  const bucketChipLabel =
    filters.bucket === "error"
      ? gt`Errors only`
      : filters.bucket === "prompt"
        ? gt`Needs a click only`
        : filters.bucket
          ? gt`${{ bucket: m(BUCKET_LABEL[filters.bucket]) }} only`
          : null;

  return (
    <aside
      ref={panelRef}
      id="panel"
      data-av-panel={panelMode}
      aria-label={gt`Agents`}
      style={panelStyle}
      className={`relative flex min-h-0 min-w-0 flex-col border-r border-border bg-card ${
        full ? "flex-1" : "shrink-0"
      }`}
    >
      {panelMode === "docked" && (
        <div
          id="splitter"
          data-av-splitter=""
          data-resizing={isResizing ? "true" : undefined}
          data-snap={snapToFull ? "true" : undefined}
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-controls="panel"
          aria-label={gt`Resize agent panel`}
          aria-valuemin={minPanelW}
          aria-valuemax={maxPanelW}
          aria-valuenow={effectiveWidth ?? DEFAULT_PANEL_W}
          aria-valuetext={gt`${{ width: effectiveWidth ?? DEFAULT_PANEL_W }} pixels wide`}
          className="absolute top-0 -right-1 bottom-0 z-10 w-2 cursor-col-resize touch-none focus-visible:outline-none"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            dragState.current = { snap: false, savedWidth: panelWidth };
            setIsResizing(true);
          }}
          onPointerMove={(event) => {
            if (!dragState.current) return;
            const left = panelRef.current?.parentElement?.getBoundingClientRect().left ?? 0;
            const nextW = event.clientX - left;
            const snap = nextW > window.innerWidth * 0.75;
            dragState.current.snap = snap;
            setSnapToFull(snap);
            setPanelWidth(clampPanelWidth(snap ? maxPanelW : nextW), false);
          }}
          onPointerUp={() => {
            const drag = dragState.current;
            if (!drag) return;
            dragState.current = null;
            setIsResizing(false);
            setSnapToFull(false);
            if (drag.snap) {
              setPanelWidth(drag.savedWidth, false);
              setPanelMode("full");
            } else if (panelWidth !== null) {
              setPanelWidth(panelWidth, true);
            }
          }}
          onPointerCancel={() => {
            dragState.current = null;
            setIsResizing(false);
            setSnapToFull(false);
          }}
          onDoubleClick={() => toggleFull()}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 80 : 16;
            const current = effectiveWidth ?? DEFAULT_PANEL_W;
            if (event.key === "ArrowRight") setPanelWidth(clampPanelWidth(current + step));
            else if (event.key === "ArrowLeft") setPanelWidth(clampPanelWidth(current - step));
            else if (event.key === "Home") setPanelWidth(minPanelW);
            else if (event.key === "End") setPanelWidth(maxPanelW);
            else if (event.key === "Enter") toggleFull();
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        />
      )}

      <div
        data-av-pbody=""
        // Rows: the notice, the head, the list. The popovers are placed in the list's row.
        className="relative grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden"
        onPointerEnter={() => {
          setPointerIn(true);
          updateEngagement(true, kbFocus, scrollHeld);
        }}
        onPointerLeave={() => {
          setPointerIn(false);
          updateEngagement(false, kbFocus, scrollHeld);
        }}
        onFocus={() => {
          const isKb = lastInputKind.current === "kb";
          setKbFocus(isKb);
          updateEngagement(pointerIn, isKb, scrollHeld);
        }}
        onBlur={(event) => {
          if (panelRef.current?.contains(event.relatedTarget as Node | null)) return;
          setKbFocus(false);
          updateEngagement(pointerIn, false, scrollHeld);
        }}
      >
        {offline && (
          <div
            id="banner"
            data-av-banner=""
            role="status"
            className="row-start-1 flex items-center gap-2 border-b border-border px-3 py-2 text-xs text-foreground"
          >
            <span>
              {problem && agentsState.updatedAt ? (
                <>
                  {problem.title} {problem.step}{" "}
                  <T>
                    Showing data from <Var>{clock(agentsState.updatedAt)}</Var>.
                  </T>
                </>
              ) : agentsState.updatedAt ? (
                <T>
                  Can&apos;t reach the Agentville engine. Showing data from{" "}
                  <Var>{clock(agentsState.updatedAt)}</Var>. Retrying…
                </T>
              ) : (
                <T>Can&apos;t reach the Agentville engine. Retrying…</T>
              )}
            </span>
            <span className="flex-1" />
            {onRetry && (
              <button
                type="button"
                id="btn-retry"
                className="cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                onClick={onRetry}
              >
                <T>Retry now</T>
              </button>
            )}
          </div>
        )}

        <div className="row-start-2 grid gap-2 border-b border-border p-3">
          <div className="flex min-w-0 items-center gap-2">
            <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-muted/40 px-2 text-muted-foreground focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
              <span aria-hidden="true">⌕</span>
              <input
                ref={searchRef}
                id="q"
                type="search"
                value={query}
                placeholder={gt`Search agents, projects, PRs`}
                aria-label={gt`Search agents`}
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 border-0 bg-transparent text-xs text-foreground outline-none"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const first = listRef.current?.querySelector<HTMLElement>(
                      "[data-av-row]:not([data-ctx='true'])[data-id]",
                    )?.dataset.id;
                    if (first) handleSelectById(first);
                  } else if (event.key === "Escape") {
                    if (query) {
                      event.preventDefault();
                      setQuery("");
                    } else {
                      event.currentTarget.blur();
                    }
                  }
                }}
              />
              <kbd
                aria-hidden="true"
                data-av-search-kbd=""
                className="rounded border border-border px-1 font-mono text-2xs text-muted-foreground"
              >
                /
              </kbd>
            </label>

            <button
              type="button"
              id="btn-full"
              aria-label={
                full
                  ? gt`Dock the panel beside the village (F or Esc)`
                  : gt`Expand to full screen (F)`
              }
              className="shrink-0 cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-1 text-xs whitespace-nowrap text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              onClick={() => toggleFull()}
            >
              {full ? "⤡" : "⤢"}
              <span data-av-expand-lbl="">
                {" "}
                {full ? (
                  <T context="Button that docks the panel beside the village">Dock</T>
                ) : (
                  <T>Expand</T>
                )}
              </span>
            </button>

            <button
              type="button"
              id="btn-collapse"
              aria-label={gt`Collapse panel (\\)`}
              className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border border-transparent bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              onClick={() => setPanelMode("collapsed")}
            >
              «
            </button>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-md bg-muted/50 p-0.5"
              role="group"
              aria-label={gt`Group by`}
            >
              {VIEWS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  id={`view-${tab}`}
                  aria-pressed={view === tab}
                  className={`cursor-pointer rounded border-0 px-2.5 py-0.5 text-xs ${
                    view === tab
                      ? "bg-accent text-foreground"
                      : "bg-transparent text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setView(tab)}
                >
                  {tab === "team" ? <T>Team</T> : tab === "tree" ? <T>Tree</T> : <T>Models</T>}
                </button>
              ))}
            </div>

            <button
              type="button"
              id="btn-filters"
              data-pop-trigger="filters"
              aria-haspopup="dialog"
              aria-expanded={activePopover === "filters"}
              className={TOOL_BUTTON}
              onClick={() => setActivePopover(activePopover === "filters" ? null : "filters")}
            >
              {activeFilterCount > 0 ? (
                <T>
                  Filters · <Var>{activeFilterCount}</Var> ▾
                </T>
              ) : (
                <T>Filters ▾</T>
              )}
            </button>

            {snapshot?.term?.available && (
              <>
                <SharedTooltipTrigger
                  label={gt`Open a plain terminal (your login shell) in your home folder`}
                  render={
                    <button
                      type="button"
                      id="btn-term"
                      className={TOOL_BUTTON}
                      onClick={() => void openPlainPaneFromList("shell")}
                    >
                      <T>+ Terminal</T>
                    </button>
                  }
                />
                <SharedTooltipTrigger
                  label={gt`Start an interactive Claude Code session in a terminal, in your home folder`}
                  render={
                    <button
                      type="button"
                      id="btn-claude"
                      className={TOOL_BUTTON}
                      onClick={() => void openPlainPaneFromList("claude")}
                    >
                      <T>+ Claude</T>
                    </button>
                  }
                />
              </>
            )}

            {index.hidden.length > 0 && (
              <button
                type="button"
                id="btn-hidden"
                data-pop-trigger="hidden"
                aria-haspopup="dialog"
                aria-expanded={activePopover === "hidden"}
                aria-label={gt`Hidden agents: see and unhide them`}
                className="cursor-pointer rounded-md border border-transparent bg-transparent px-2.5 py-0.5 text-xs whitespace-nowrap text-muted-foreground hover:bg-muted/60 hover:text-foreground aria-expanded:bg-muted/60 aria-expanded:text-foreground"
                onClick={() => setActivePopover(activePopover === "hidden" ? null : "hidden")}
              >
                <T>
                  <Var>{index.hidden.length}</Var> hidden
                </T>
              </button>
            )}
          </div>

          {(bucketChipLabel ||
            filters.projects.length > 0 ||
            filters.harness.length > 0 ||
            filters.roles.length > 0 ||
            filters.showHidden) && (
            <div id="fchips" className="flex flex-wrap gap-1">
              {bucketChipLabel && (
                <button
                  type="button"
                  data-av-fchip=""
                  data-clear="bucket"
                  className="cursor-pointer rounded-full border-0 bg-muted px-2 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
                  onClick={() => clearFilter("bucket")}
                >
                  <span className="sr-only">
                    <T>Remove filter </T>
                  </span>
                  {bucketChipLabel}
                  <span aria-hidden="true"> ×</span>
                </button>
              )}
              {filters.projects.map((project) => (
                <button
                  key={`p:${project}`}
                  type="button"
                  data-av-fchip=""
                  data-clear="projects"
                  data-value={project}
                  className="cursor-pointer rounded-full border-0 bg-muted px-2 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
                  onClick={() => clearFilter("projects", project)}
                >
                  <span className="sr-only">
                    <T>Remove filter </T>
                  </span>
                  {project}
                  <span aria-hidden="true"> ×</span>
                </button>
              ))}
              {filters.harness.map((harness) => (
                <button
                  key={`h:${harness}`}
                  type="button"
                  data-av-fchip=""
                  data-clear="harness"
                  data-value={harness}
                  className="cursor-pointer rounded-full border-0 bg-muted px-2 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
                  onClick={() => clearFilter("harness", harness)}
                >
                  <span className="sr-only">
                    <T>Remove filter </T>
                  </span>
                  <T>
                    Harness: <Var>{HARNESS_LABEL[harness] ?? harness}</Var>
                  </T>
                  <span aria-hidden="true"> ×</span>
                </button>
              ))}
              {filters.roles.map((role) => (
                <button
                  key={`r:${role}`}
                  type="button"
                  data-av-fchip=""
                  data-clear="roles"
                  data-value={role}
                  className="cursor-pointer rounded-full border-0 bg-muted px-2 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
                  onClick={() => clearFilter("roles", role)}
                >
                  <span className="sr-only">
                    <T>Remove filter </T>
                  </span>
                  <T>
                    Role: <Var>{m(ROLE_LABEL[role as Agent["role"]])}</Var>
                  </T>
                  <span aria-hidden="true"> ×</span>
                </button>
              ))}
              {filters.showHidden && (
                <button
                  type="button"
                  data-av-fchip=""
                  data-clear="hidden"
                  className="cursor-pointer rounded-full border-0 bg-muted px-2 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
                  onClick={() => clearFilter("hidden")}
                >
                  <span className="sr-only">
                    <T>Remove filter </T>
                  </span>
                  <T>Showing hidden</T>
                  <span aria-hidden="true"> ×</span>
                </button>
              )}
            </div>
          )}
        </div>

        {activePopover === "filters" && (
          <FiltersPopover
            allAgents={rawAgents}
            filters={filters}
            compact={compact}
            onToggleFilterItem={toggleFilterItem}
            onSetShowHidden={setShowHidden}
            onSetCompact={setCompact}
          />
        )}

        {activePopover === "hidden" && index.hidden.length > 0 && (
          <HiddenAgentsPopover
            allAgents={rawAgents}
            hiddenAgents={index.hidden}
            onUnhidden={(ids) => {
              if (ids.length === 1) {
                const unhidden = index.hidden.find((a) => a.id === ids[0]);
                if (unhidden) announce(gt`${{ name: unhidden.name }} is shown again`);
              } else {
                announce(gt`${{ count: ids.length }} agents shown again`);
              }
              if (ids.length >= index.hidden.length) {
                setActivePopover(null);
                searchRef.current?.focus();
              }
            }}
          />
        )}

        <div
          ref={listRef}
          id="list"
          tabIndex={-1}
          data-compact={compact ? "true" : undefined}
          data-full={full ? "true" : undefined}
          className="row-start-3 overflow-auto outline-none"
          onScroll={() => {
            setScrollHeld(true);
            updateEngagement(pointerIn, kbFocus, true);
            window.clearTimeout(scrollHoldTimer.current);
            scrollHoldTimer.current = window.setTimeout(() => {
              setScrollHeld(false);
              updateEngagement(pointerIn, kbFocus, false);
            }, SCROLL_HOLD_MS);
          }}
          onPointerDown={(event) => {
            pointerDownPos.current = { x: event.clientX, y: event.clientY };
          }}
          // The first click can move rows (it unfolds the team of the agent it selects), and so can a
          // poll. The rest of a double click still acts on the agent under the first one, in every view.
          onClickCapture={(event) => {
            const id = rowAgent(event.target);
            if (event.detail === 1) firstClicked.current = id;
            else if (event.detail > 1 && id !== firstClicked.current) event.stopPropagation();
          }}
          onDoubleClickCapture={(event) => {
            const first = firstClicked.current;
            if (rowAgent(event.target) === first) return;
            event.stopPropagation();
            const agent = first ? index.byId.get(first) : undefined;
            if (agent) handleActivate(agent, { x: event.clientX, y: event.clientY });
          }}
          onClick={(event) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest(INTERACTIVE_SELECTOR)) return;
            const down = pointerDownPos.current;
            pointerDownPos.current = null;
            if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
            if (String(window.getSelection?.() ?? "").length > 0) return;
            if (selectedId) selectAgent(null);
          }}
          onKeyDown={(event) =>
            handleListKeyDown(event, {
              selectedId,
              isDockedTeam: panelMode !== "full" && view === "team",
              isOpen: isTeamNodeOpen,
              onSelect: handleSelectById,
              onMenu: (id, row) => {
                const bounds = row.getBoundingClientRect();
                openAgentMenu(id, { x: bounds.left, y: bounds.bottom });
              },
              onToggleOpen: handleToggleOpen,
            })
          }
        >
          {loading ? (
            <div className="pt-3" aria-busy="true" aria-label={gt`Loading agents`}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="mx-3 my-1 h-10 rounded bg-muted/60 opacity-70" />
              ))}
            </div>
          ) : !snapshot ? (
            <div className="grid gap-2 px-3 py-6 text-xs text-muted-foreground">
              <b className="text-sm text-foreground">{problem?.title ?? <T>No data yet.</T>}</b>
              <span>
                {problem?.step ?? (
                  <T>
                    The Agentville engine isn&apos;t answering. This list fills in as soon as it
                    does.
                  </T>
                )}
              </span>
            </div>
          ) : rawAgents.length === 0 ? (
            <div className="grid gap-2 px-3 py-6 text-xs text-muted-foreground">
              <b className="text-sm text-foreground">
                <T>No agents found yet.</T>
              </b>
              <span>
                <T>
                  Agentville reads Claude Code sessions from{" "}
                  <code className="font-mono text-2xs text-foreground">~/.claude</code> and Codex
                  sessions from <code className="font-mono text-2xs text-foreground">~/.codex</code>
                  , read-only. Start a session in either and it appears here within a few seconds.
                </T>
              </span>
              <span>
                <T>Looked in:</T>
              </span>
              <ul className="list-disc pl-4">
                <li>
                  <T>
                    Claude Code:{" "}
                    <code className="font-mono text-2xs text-foreground">~/.claude</code> (or{" "}
                    <code className="font-mono text-2xs text-foreground">$CLAUDE_CONFIG_DIR</code>)
                    <Var>{claudeStatus}</Var>
                  </T>
                </li>
                <li>
                  <T>
                    Codex: <code className="font-mono text-2xs text-foreground">~/.codex</code> (or{" "}
                    <code className="font-mono text-2xs text-foreground">$CODEX_HOME</code>)
                    <Var>{codexStatus}</Var>
                  </T>
                </li>
              </ul>
            </div>
          ) : index.visible.length === 0 ? (
            <div className="grid gap-2 px-3 py-6 text-xs text-muted-foreground">
              <b className="text-sm text-foreground">
                <T>
                  All <Var>{rawAgents.length}</Var> agents are hidden.
                </T>
              </b>
              <span>
                <button
                  type="button"
                  data-act="showhidden"
                  className="cursor-pointer border-0 bg-transparent p-0 text-foreground underline"
                  onClick={() => setShowHidden(true)}
                >
                  <T>Show hidden agents</T>
                </button>
              </span>
            </div>
          ) : view !== "team" ? (
            <Tab
              store={agentsStore}
              {...(selectedId ? { selectedId } : {})}
              revealId={revealId}
              onRevealed={endReveal}
              {...(filteringNow
                ? { matches: (agent: Agent) => matchesFilters(agent, filters, query) }
                : {})}
              onSelect={(agent) => select(agent.id)}
              onActivate={handleActivate}
              onMenu={(agent, point) => openAgentMenu(agent.id, point)}
            />
          ) : filteringNow && !hasMatches ? (
            <>
              <div className="grid gap-2 px-3 py-6 text-xs text-muted-foreground">
                {query.trim() ? (
                  <>
                    <b className="text-sm wrap-anywhere text-foreground">
                      <T>
                        No agents match “<Var>{query.trim()}</Var>”.
                      </T>
                    </b>
                    <span>
                      <button
                        type="button"
                        data-act="clearsearch"
                        className="cursor-pointer border-0 bg-transparent p-0 text-foreground underline"
                        onClick={() => setQuery("")}
                      >
                        <T>Clear search</T>
                      </button>
                    </span>
                  </>
                ) : (
                  <>
                    <b className="text-sm text-foreground">
                      <T>No agents match these filters.</T>
                    </b>
                    <span>
                      <button
                        type="button"
                        data-act="clearfilters"
                        className="cursor-pointer border-0 bg-transparent p-0 text-foreground underline"
                        onClick={() => clearAllFilters()}
                      >
                        <T>Clear filters</T>
                      </button>
                    </span>
                  </>
                )}
              </div>
              <ConversationSearchSection
                hits={convHits}
                byId={index.byId}
                serverTime={serverTime}
                onSelectConversation={handleConversationSelect}
              />
            </>
          ) : (
            <>
              {panelMode === "full" ? (
                <FullTeamView
                  sections={heldFullSections}
                  byId={index.byId}
                  serverTime={serverTime}
                  dupOf={dupOf}
                  selectedId={selectedId}
                  compact={compact}
                  wide={wide}
                  heldNotice={held}
                  onSelect={handleSelectAgent}
                  onActivate={handleActivate}
                  onGoToAgent={handleGoToAgent}
                />
              ) : effectiveDockedModel ? (
                <DockedTeamView
                  model={effectiveDockedModel}
                  byId={index.byId}
                  serverTime={serverTime}
                  dupOf={dupOf}
                  selectedId={selectedId}
                  compact={compact}
                  wide={wide}
                  heldNotice={held}
                  onSelect={handleSelectAgent}
                  onActivate={handleActivate}
                  onToggleOpen={handleToggleOpen}
                  onExpandAll={handleExpandAll}
                  onCollapseAll={handleCollapseAll}
                  onExpandResting={expandResting}
                />
              ) : null}
              <ConversationSearchSection
                hits={convHits}
                byId={index.byId}
                serverTime={serverTime}
                onSelectConversation={handleConversationSelect}
              />
            </>
          )}
        </div>
      </div>

      {toastView}

      <div className="sr-only" id="live" aria-live="polite">
        {liveAnnouncement}
      </div>
    </aside>
  );
}
