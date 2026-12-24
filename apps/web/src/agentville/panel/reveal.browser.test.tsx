/** An agent selected outside the list comes into view there: legacy `panel.reveal`, `tree.reveal`. */
import type { Agent } from "@t3tools/agentville-client";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { clickAt } from "../clicks.fixture";
import { AgentvillePanel } from "./AgentvillePanel";
import {
  createMockAgentsStore,
  FIXTURE_NOW,
  makeAgent,
  makeSnapshot,
  resetPanelState,
} from "./fixtures";
import type { PanelMode, PanelView } from "./model";
import { AgentsStoreContext, usePanelStore } from "./panelStore";
import "../../index.css";

const state = () => usePanelStore.getState();

/** 25 teams of two, and somebody behind each kind of fold. */
function teams(): Agent[] {
  const report = { role: "sub", kind: "subagent" } as const;
  return [
    ...Array.from({ length: 25 }, (_, i) => [
      makeAgent({ id: `lead-${i}`, role: "lead" }),
      makeAgent({ id: `sub-${i}`, parentId: `lead-${i}`, ...report }),
    ]).flat(),
    makeAgent({ id: "quiet", parentId: "lead-24", bucket: "resting", ...report }),
    makeAgent({ id: "failed", parentId: "lead-12", bucket: "stalled", severity: "error" }),
    makeAgent({ id: "failing", parentId: "lead-20", bucket: "stalled", severity: "attention" }),
    makeAgent({ id: "old-lead", role: "lead", bucket: "resting", project: "" }),
    makeAgent({ id: "old-sub", parentId: "old-lead", bucket: "resting", project: "", ...report }),
    makeAgent({ id: "old-solo", bucket: "resting" }),
  ];
}

/** The panel beside something else that has the keyboard, before the agents have come. */
async function open(view: PanelView, mode: PanelMode, width: number) {
  // The full view sets its cards in columns: with only two, the last ones are out of view.
  await page.viewport(mode === "full" ? 800 : 1440, 500);
  resetPanelState(mode);
  state().setPanelWidth(width);
  state().setView(view);
  const store = createMockAgentsStore({ snapshot: null, error: null, updatedAt: null });
  const screen = await render(
    <AgentsStoreContext value={store}>
      <div className="flex h-screen">
        <AgentvillePanel />
        <input aria-label="Elsewhere" />
      </div>
    </AgentsStoreContext>,
    { router: false },
  );
  const root = screen.container;
  const elsewhere = root.querySelector<HTMLElement>('[aria-label="Elsewhere"]')!;
  elsewhere.focus();
  const list = () => root.querySelector<HTMLElement>(view === "tree" ? '[role="tree"]' : "#list")!;
  const row = (id: string) => root.querySelector<HTMLElement>(`[data-agent-id="${id}"]`);
  return {
    list,
    row,
    elsewhere,
    come: (agents: ReadonlyArray<Agent>) =>
      store.push({ snapshot: makeSnapshot(agents), error: null, updatedAt: FIXTURE_NOW }),
    /** All of it is in view, and in the tree it is the active node, a third from the top. */
    async expectAt(id: string) {
      await vi.waitFor(() => {
        const [box, port] = [row(id)!.getBoundingClientRect(), list().getBoundingClientRect()];
        expect(box.top).toBeGreaterThanOrEqual(port.top - 1);
        expect(box.bottom).toBeLessThanOrEqual(port.top + list().clientHeight + 1);
        if (view !== "tree") return;
        expect(list().getAttribute("aria-activedescendant")).toBe(row(id)!.id);
        const middle = width < 640 ? 0 : box.height / 2;
        const { scrollTop, scrollHeight, clientHeight } = list();
        const wanted = scrollTop + box.top - port.top + middle - clientHeight / 3;
        const to = Math.max(0, Math.min(wanted, scrollHeight - clientHeight));
        expect(Math.abs(scrollTop - to)).toBeLessThan(2);
      });
    },
    async [Symbol.asyncDispose]() {
      await screen.unmount();
      history.replaceState(null, "", location.pathname + location.search);
    },
  };
}

it.each([
  ["Team", "team", "docked", 400, "quiet"],
  ["the full Team", "team", "full", 400, "sub-24"],
  ["Tree", "tree", "docked", 400, "sub-24"],
  ["Tree", "tree", "docked", 400, "quiet"],
  ["Tree", "tree", "docked", 400, "old-sub"],
  ["Tree", "tree", "docked", 400, "old-solo"],
  ["the wide Tree", "tree", "docked", 800, "sub-24"],
  ["the wide Tree", "tree", "docked", 800, "quiet"],
  ["the wide Tree", "tree", "docked", 800, "old-sub"],
  ["the wide Tree", "tree", "docked", 800, "old-solo"],
] as const)(
  "[parity:D13] in %s (%s, %s, %i px) a page opened on #agent=%s shows it once the agents have come",
  async (_, view, mode, width, id) => {
    history.replaceState(null, "", "#agent=" + id);
    await using screen = await open(view, mode, width);
    expect(screen.row(id)).toBeNull();
    screen.come(teams());
    await screen.expectAt(id);
    expect(screen.list().scrollTop).toBeGreaterThan(0);
    expect(document.activeElement).toBe(screen.elsewhere);
    expect(state().revealId).toBeNull();
  },
);

it.each([
  ["Team", "team", 400],
  ["Tree", "tree", 400],
  ["the wide Tree", "tree", 800],
] as const)(
  "[parity:C4] %s (%s, %i px) that opens for an agent picked beside it opens at that agent",
  async (_, view, width) => {
    history.replaceState(null, "", location.pathname + location.search);
    await using screen = await open(view, "collapsed", width);
    const agents = teams();
    screen.come(agents);
    // What the village does with a list that was put away.
    state().selectAgent("quiet");
    state().revealAgent("quiet", agents);
    state().setPanelMode("docked");
    await vi.waitFor(() => expect(screen.row("quiet")).toBeTruthy());
    await screen.expectAt("quiet");
    expect(screen.list().scrollTop).toBeGreaterThan(0);
    expect(state().revealId).toBeNull();
  },
);

it("[parity:D13] a link to an agent in a folded branch of the Tree unfolds it", async () => {
  history.replaceState(null, "", location.pathname + location.search);
  await using screen = await open("tree", "docked", 400);
  screen.come(teams());
  await vi.waitFor(() => expect(screen.row("sub-0")).toBeTruthy());
  screen.row("lead-0")!.querySelector<HTMLElement>('[aria-label="Fold reports"]')!.click();
  await vi.waitFor(() => expect(screen.row("sub-0")).toBeNull());
  location.hash = "#agent=sub-0";
  await screen.expectAt("sub-0");
});

it.each([
  ["Team", "team", 400],
  ["Tree", "tree", 400],
  ["the wide Tree", "tree", 800],
] as const)(
  "a click on an agent in %s itself (%s, %i px) scrolls nothing and leaves the filter and the search",
  async (_, view, width) => {
    history.replaceState(null, "", location.pathname + location.search);
    await using screen = await open(view, "docked", width);
    const failed = { bucket: "stalled", severity: "error" } as const;
    screen.come(Array.from({ length: 120 }, (_, i) => makeAgent({ id: `failed-${i}`, ...failed })));
    // Taken off when an agent is picked elsewhere, as "error" is not a status of its own.
    state().toggleBucketFilter("error");
    state().setQuery("failed");
    await vi.waitFor(() => expect(screen.row("failed-0")).toBeTruthy());
    const list = screen.list();
    const lower = () => list.getBoundingClientRect().top + list.clientHeight;
    const cut = () =>
      [...list.querySelectorAll<HTMLElement>("[data-agent-id]")].find((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return top < lower() - 4 && bottom > lower() + 4;
      });
    // Rows may end exactly at the edge, so go on until one lies across it.
    await vi.waitFor(() => {
      list.scrollTop += 7;
      expect(cut()).toBeTruthy();
    });
    const at = list.scrollTop;
    expect(at).toBeGreaterThan(0);
    const row = cut()!;
    const box = row.getBoundingClientRect();
    clickAt({ x: box.left + 60, y: (box.top + lower()) / 2 });
    await vi.waitFor(() => expect(state().selectedId).toBe(row.dataset.agentId));
    await vi.waitFor(() =>
      expect(row.getAttribute(view === "tree" ? "aria-selected" : "aria-current")).toBe("true"),
    );
    expect(list.scrollTop).toBe(at);
    expect(state().filters.bucket).toBe("error");
    expect(state().query).toBe("failed");
  },
);

it.each([
  ["Team", "team", 400],
  ["Tree", "tree", 400],
  ["the wide Tree", "tree", 800],
] as const)(
  "[parity:D13] J in %s (%s, %i px) goes through who matches the filter and brings each into view",
  async (_, view, width) => {
    history.replaceState(null, "", location.pathname + location.search);
    await using screen = await open(view, "docked", width);
    screen.come(teams());
    screen.elsewhere.blur();
    await vi.waitFor(() => expect(screen.row("lead-0")).toBeTruthy());
    // Team has who needs someone at its top, so from there J would have nothing to scroll.
    screen.list().scrollTop = screen.list().scrollHeight;
    expect(screen.list().scrollTop).toBeGreaterThan(0);
    await userEvent.keyboard("j");
    expect(state().selectedId).toBe("failed");
    await screen.expectAt("failed");
    // Only among the matches, so neither has to go.
    state().toggleBucketFilter("stalled");
    state().setQuery("failing");
    await userEvent.keyboard("j");
    expect(state().selectedId).toBe("failing");
    await screen.expectAt("failing");
    expect(state().filters.bucket).toBe("stalled");
    expect(state().query).toBe("failing");
    // Errors are only some of the stalled ones: as in Agentville, that filter ends here.
    state().setQuery("");
    state().toggleBucketFilter("error");
    await userEvent.keyboard("j");
    expect(state().selectedId).toBe("failed");
    expect(state().filters.bucket).toBeNull();
    await screen.expectAt("failed");
  },
);
