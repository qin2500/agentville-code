import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { makeAgent, makeSnapshot } from "../panel/fixtures";
import { villageStore } from "../village/store";
import { configureEngineActions, type EngineActions } from "./actions";
import { leaves } from "./model";
import {
  closeAgentTerminal,
  closePane,
  layoutPoppedOut,
  openAgentTerminal,
  panePoppedOut,
  resetMux,
  splitPane,
  swapPanes,
  useMux,
} from "./store";

/** Records what the engine was asked to end. */
function fakeActions() {
  const ended: string[] = [];
  const refuse = async () => ({ _tag: "Unreachable" }) as const;
  const actions: EngineActions = {
    popout: refuse,
    popoutLayout: refuse,
    openPlain: refuse,
    openObserver: refuse,
    end: async (id) => {
      ended.push(id);
    },
  };
  configureEngineActions(actions);
  return ended;
}

const state = () => useMux.getState();
const shown = () => leaves(state().layout);

afterEach(() => {
  resetMux();
  configureEngineActions(null);
});

describe("the terminal view's layout", () => {
  it("opens one agent alone, then another takes the focused pane", () => {
    openAgentTerminal("a", "Alpha");
    expect([state().open, shown(), state().focus]).toEqual([true, ["a"], "a"]);
    openAgentTerminal("b");
    expect(shown()).toEqual(["b"]);
    expect(state().names).toEqual({ a: "Alpha" });
  });

  it("a drop splits beside the target and focuses the new pane; its pane opens again later", () => {
    openAgentTerminal("a");
    expect(splitPane("b", "a", "right")).toBe(true);
    expect(splitPane("c", "b", "bottom")).toBe(true);
    expect([shown(), state().focus]).toEqual([["a", "b", "c"], "c"]);
    expect(splitPane("c", "c", "left")).toBe(false);
    closeAgentTerminal();
    expect([state().open, shown()]).toEqual([false, ["a", "b", "c"]]);
    // Leaving the view keeps the layout: opening one of its agents brings it all back.
    openAgentTerminal("b");
    expect([state().open, shown(), state().focus]).toEqual([true, ["a", "b", "c"], "b"]);
  });

  it("reopening drops the panes of agents that are gone, not of ones that could not be read", () => {
    openAgentTerminal("a");
    splitPane("unread", "a", "right");
    splitPane("gone", "unread", "right");
    closeAgentTerminal();
    const snapshot = makeSnapshot([makeAgent({ id: "a" })], { unreadAgentIds: ["unread"] });
    using _state = vi
      .spyOn(villageStore, "getState")
      .mockReturnValue({ snapshot, error: null, updatedAt: 1 });
    openAgentTerminal("a");
    expect(shown()).toEqual(["a", "unread"]);
  });

  it("× gives the space to the sibling and the focus with it; the last pane closes the view", () => {
    openAgentTerminal("a");
    splitPane("b", "a", "right");
    closePane("b");
    expect([shown(), state().focus]).toEqual([["a"], "a"]);
    closePane("a");
    expect([state().open, state().layout]).toEqual([false, null]);
  });

  it("swapping two panes keeps the shape", () => {
    openAgentTerminal("a");
    splitPane("b", "a", "bottom");
    const before = state().layout;
    swapPanes("a", "b");
    expect(shown()).toEqual(["b", "a"]);
    expect(state().layout).toMatchObject({ dir: (before as { dir: string }).dir });
  });

  it("a plain pane's process ends with its ×, and when the view closes with nobody in it", () => {
    const ended = fakeActions();
    openAgentTerminal("shell:one");
    splitPane("shell:two", "shell:one", "right");
    splitPane("agent", "shell:two", "right");
    closePane("shell:one");
    expect(ended).toEqual(["shell:one"]);
    closeAgentTerminal();
    expect(ended).toEqual(["shell:one", "shell:two"]);
    expect(shown()).toEqual(["agent"]);
  });

  it("a popped-out pane leaves the layout; a popped-out layout empties it", () => {
    openAgentTerminal("a");
    splitPane("b", "a", "right");
    panePoppedOut("b");
    expect([state().open, shown()]).toEqual([true, ["a"]]);
    panePoppedOut("a");
    expect(state().open).toBe(false);
    openAgentTerminal("a");
    splitPane("b", "a", "right");
    layoutPoppedOut();
    expect([state().open, state().layout]).toEqual([false, null]);
  });
});
