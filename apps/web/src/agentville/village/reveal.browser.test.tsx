/** An agent picked in the village comes into view in the list beside it, as in Agentville. */
import { expect, it, vi } from "vite-plus/test";
import { usePanelStore } from "../panel/panelStore";
import { paritySnapshot } from "./parity.fixture";
import { type Canvas, mount, settled, setup, slow } from "./testing/mountVillage";

const state = () => usePanelStore.getState();

/** The fleet with a resting report under its lead, and enough others to fill the list. */
function crowd() {
  const base = paritySnapshot();
  const like = (id: string) => base.agents.find((a) => a.id === id)!;
  return {
    ...base,
    agents: [
      ...base.agents,
      { ...like("sub-a"), id: "quiet-report", name: "quiet-report", bucket: "resting" },
      ...Array.from({ length: 12 }, (_, i) => ({
        ...like("waiting"),
        id: `more-${i}`,
        name: `more-${i}`,
      })),
    ],
  };
}

/** With the keyboard: the village's cursor goes to the agent, and Enter picks it. */
function pick(canvas: Canvas, id: string) {
  const press = (key: string) =>
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  canvas.focus();
  // The cursor starts from whoever is selected. That alone changes nothing in the list.
  state().selectAgent(id);
  press("ArrowRight");
  press("ArrowLeft");
  press("Enter");
  expect(state().selectedId).toBe(id);
}

it.each([
  ["Team", "team", 400],
  ["Tree", "tree", 400],
  ["the wide Tree", "tree", 800],
] as const)(
  "[parity:C4] an agent picked in the village comes into view in %s (%s, %i px) beside it",
  async (_, view, width) => {
    setup();
    state().hydrateFromStorage();
    state().setPanelWidth(width);
    const fleet = crowd();
    await using page = await mount({ panel: "docked", height: 560, snapshot: () => fleet });
    state().setView(view);
    const canvas = await page.canvas();
    await settled(canvas);
    const node = (id: string) =>
      page.screen.container.querySelector<HTMLElement>(`#list [data-agent-id="${id}"]`);
    const port = () =>
      page.screen.container.querySelector<HTMLElement>(
        view === "tree" ? '#list [role="tree"]' : "#list",
      )!;
    await vi.waitFor(() => expect(node("lead")).toBeTruthy(), slow);
    if (view === "tree") {
      node("lead")!.querySelector<HTMLElement>('[aria-label="Fold reports"]')!.click();
      await vi.waitFor(() => expect(node("sub-a")).toBeNull());
    }
    // Another status and a search it doesn't match, either of which hides it.
    state().toggleBucketFilter("waiting");
    state().setQuery("more");
    await vi.waitFor(() => expect(node("lead")).toBeNull());
    port().scrollTop = port().scrollHeight;

    pick(canvas, "quiet-report");
    expect(state().filters.bucket).toBeNull();
    expect(state().query).toBe("");
    await vi.waitFor(() => {
      const [box, room] = [node("quiet-report")!, port()].map((el) => el.getBoundingClientRect());
      expect(box!.top).toBeGreaterThanOrEqual(room!.top - 1);
      expect(box!.bottom).toBeLessThanOrEqual(room!.bottom + 1);
      if (view === "tree")
        expect(port().getAttribute("aria-activedescendant")).toBe(node("quiet-report")!.id);
    });
    // Its whole branch is open, not just the way to a match of the search.
    expect(node("sub-a")).toBeTruthy();
    expect(document.activeElement).toBe(canvas);

    // A search that finds it stays.
    state().toggleBucketFilter("waiting");
    state().setQuery("quiet");
    pick(canvas, "quiet-report");
    expect(state().filters.bucket).toBeNull();
    expect(state().query).toBe("quiet");
  },
);
