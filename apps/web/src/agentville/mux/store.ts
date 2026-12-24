/**
 * The terminal view's split layout (B12), kept while the view is closed: opening one of its agents
 * again brings it all back. Every pane is its own engine session; leaving the screen only hides it.
 */
import { create } from "zustand";

import { usePanelStore } from "../panel/panelStore";
import { villageStore } from "../village/store";
import {
  agentOfPane,
  isKnownPane,
  isOrphanPlainPane,
  isPlainPane,
  paneOfAgent,
} from "../panes/plain";
import { engineActions } from "./actions";
import * as Mux from "./model";

interface MuxState {
  /** Whether the terminal view is on screen. */
  readonly open: boolean;
  readonly layout: Mux.MuxTree;
  /** The pane with the keyboard; the header, Stop and pop-out act on it. */
  readonly focus: string | null;
  /**
   * New each time that pane is to get the keyboard, also when it was in focus already. `asked`:
   * somebody opened that terminal. Any other change leaves a text field or a dialog its keyboard.
   */
  readonly turn: { readonly asked: boolean };
  /** Names panes opened with, until the agents snapshot has them. */
  readonly names: Readonly<Record<string, string>>;
}

export const useMux = create<MuxState>(() => ({
  open: false,
  layout: null,
  focus: null,
  turn: { asked: true },
  names: {},
}));

const snapshot = () => villageStore.getState().snapshot;

function withName(id: string, name: string | undefined) {
  const { names } = useMux.getState();
  return name && names[id] !== name ? { ...names, [id]: name } : names;
}

/**
 * Show agent `agentId` (a villager, the list, its menu). In the open view its pane is focused if it
 * has one, else it takes the focused pane. Opening the view brings back the layout it was left
 * with when that holds this agent; otherwise it opens alone. An agent running inside a plain pane
 * opens that pane.
 */
export function openAgentTerminal(agentId: string, name?: string): void {
  const id = paneOfAgent(snapshot(), agentId) ?? agentId;
  const { open, focus } = useMux.getState();
  let { layout } = useMux.getState();
  if (!open) {
    for (const other of Mux.leaves(layout)) {
      if (other !== id && !isKnownPane(snapshot(), other)) layout = Mux.remove(layout, other);
    }
    if (!Mux.has(layout, id)) layout = Mux.leaf(id);
  } else if (!Mux.has(layout, id)) {
    layout = focus && Mux.has(layout, focus) ? Mux.replace(layout, focus, id) : Mux.leaf(id);
  }
  const turn = { asked: true };
  useMux.setState({ open: true, layout, focus: id, turn, names: withName(id, name) });
}

/** Leave the view (Close, Shift+Esc): panes stay live, hidden; plain panes nobody can find end. */
export function closeAgentTerminal(): void {
  const { layout } = useMux.getState();
  let kept = layout;
  for (const id of Mux.leaves(layout)) {
    if (!isOrphanPlainPane(snapshot(), id)) continue;
    void engineActions().end(id);
    kept = Mux.remove(kept, id);
  }
  useMux.setState({ open: false, layout: kept, focus: null });
}

export function focusPane(id: string | null): void {
  const { layout, focus } = useMux.getState();
  if (id && id !== focus && Mux.has(layout, id)) useMux.setState({ focus: id });
}

/** The keyboard is in pane `id`: the list, the village and the address follow it. */
export function paneFocused(id: string): void {
  focusPane(id);
  const { agents } = snapshot() ?? {};
  if (isPlainPane(id)) usePanelStore.getState().selectAgent(agentOfPane(snapshot(), id));
  else if (agents?.some((agent) => agent.id === id)) usePanelStore.getState().selectAgent(id);
}

/** A drop: `id` beside the pane of `target`, on `side` of it. False when nothing changed. */
export function splitPane(id: string, target: string, side: Mux.DropSide, name?: string): boolean {
  const { open, layout } = useMux.getState();
  if (!open || !layout) return false;
  const pane = paneOfAgent(snapshot(), id) ?? id;
  const next = Mux.insert(layout, target, pane, side);
  if (next === layout) return false;
  const turn = { asked: false };
  useMux.setState({ layout: next, focus: pane, turn, names: withName(pane, name) });
  return true;
}

/** × on a pane: it leaves the layout (a plain pane's process ends); its sibling takes the space. */
export function closePane(id: string): void {
  const { layout, focus } = useMux.getState();
  if (!Mux.has(layout, id)) return;
  if (isPlainPane(id)) void engineActions().end(id);
  const rest = Mux.remove(layout, id);
  if (!rest) {
    useMux.setState({ layout: null });
    closeAgentTerminal();
    return;
  }
  const next = focus && focus !== id ? focus : Mux.sibling(layout, id);
  useMux.setState({ layout: rest, focus: next, turn: { asked: false } });
}

export function movePaneFocus(id: string, direction: Mux.MuxDirection): void {
  focusPane(Mux.neighbor(useMux.getState().layout, id, direction));
}

export function cyclePaneFocus(id: string, step: 1 | -1): void {
  focusPane(Mux.cycle(useMux.getState().layout, id, step));
}

export function nudgeDivider(id: string, direction: Mux.MuxDirection): void {
  const { layout } = useMux.getState();
  const next = Mux.nudge(layout, id, direction, 0.05);
  if (next !== layout) useMux.setState({ layout: next });
}

export function equalizePanes(): void {
  useMux.setState({ layout: Mux.equalize(useMux.getState().layout) });
}

export function resizeSplit(path: string, ratio: number): void {
  useMux.setState({ layout: Mux.resize(useMux.getState().layout, path, ratio) });
}

/** Drag a pane by its bar onto another: the two trade places, shape and ratios stay. */
export function swapPanes(a: string, b: string): void {
  const { layout } = useMux.getState();
  const next = Mux.swap(layout, a, b);
  if (next !== layout) useMux.setState({ layout: next, focus: a, turn: { asked: false } });
}

/** One pane went to the terminal app: alone it closes the view, one of several leaves the layout. */
export function panePoppedOut(id: string): void {
  if (Mux.count(useMux.getState().layout) > 1) closePane(id);
  else closeAgentTerminal();
}

/** The layout lives in Ghostty now: opening one of its agents again starts a single pane. */
export function layoutPoppedOut(): void {
  useMux.setState({ open: false, layout: null, focus: null });
}

/** Tests start from an empty view. */
export function resetMux(): void {
  useMux.setState({ open: false, layout: null, focus: null, names: {} });
}
