/** A terminal opens below the village and its list: the selected agent stays in view, as in Agentville. */
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { clickAt } from "../clicks.fixture";
import { closeAgentTerminal, openAgentTerminal, resetMux } from "../mux/store";
import type { PanelView } from "../panel/model";
import { usePanelStore } from "../panel/panelStore";
import { configureTerminals, resetTerminals } from "../terminal/registry";
import { createFakeEngine } from "../terminal/testing/fakeEngine";
import { paritySnapshot } from "./parity.fixture";
import { mount, settled, setup, slow, zoomIn } from "./testing/mountVillage";

const state = () => usePanelStore.getState();

/** Forty jobs that can each have a terminal: far more rows than the list has room for. */
function jobs() {
  const base = paritySnapshot();
  const like = base.agents.find((a) => a.id === "waiting")!;
  const agents = Array.from({ length: 40 }, (_, i) => {
    const id = `job-${i}`;
    return { ...like, id, name: id, safeName: id, shortName: id, title: id, kind: "job" };
  });
  return { ...base, agents, term: { available: true, running: [], plain: [] } };
}

const MODELS = { serverTime: 1, profile: "personal", catchingUp: false, models: [], agents: [] };

async function open(view: PanelView, panel: number, width: number, height: number) {
  setup();
  state().hydrateFromStorage();
  state().setPanelWidth(panel);
  configureTerminals({ transport: createFakeEngine().transport });
  const fleet = jobs();
  const page = await mount({ panel: "docked", width, height, snapshot: () => fleet });
  const request = vi.mocked(window.fetch);
  const others = request.getMockImplementation()!;
  request.mockImplementation((url, init) =>
    String(url) === "/api/agentville/models"
      ? Promise.resolve(Response.json(MODELS))
      : others(url, init),
  );
  state().setView(view);
  const root = page.screen.container;
  const canvas = await page.canvas();
  await settled(canvas);
  const port = () =>
    root.querySelector<HTMLElement>(
      { team: "#list", tree: '#list [role="tree"]', models: "#list section" }[view],
    )!;
  const row = (id: string) => port().querySelector<HTMLElement>(`[data-agent-id="${id}"]`);
  /** The row's edges in the list, whose own are 0 and its height. */
  const edges = (id: string) => {
    const box = row(id)!.getBoundingClientRect();
    const top = box.top - port().getBoundingClientRect().top;
    return { top, bottom: top + box.height };
  };
  const inView = () =>
    [...port().querySelectorAll<HTMLElement>("[data-agent-id]")]
      .map((el) => el.dataset.agentId!)
      .filter((id) => edges(id).top >= 0 && edges(id).bottom <= port().clientHeight)
      .toSorted((a, b) => edges(a).top - edges(b).top);
  await vi.waitFor(() => expect(inView().length).toBeGreaterThan(3), slow);
  return {
    canvas,
    port,
    row,
    edges,
    /** The one the list shows as selected. */
    selected: () =>
      port().querySelector<HTMLElement>('[aria-current="true"], [aria-selected="true"]')?.dataset
        .agentId,
    /** The rows that are all in view, from the top. */
    inView,
    /** The last of them once the list is scrolled down a little. */
    async low() {
      // The menu closes when it hears of a scrolling outside it, so not of this one.
      const heard = new Promise((resolve) =>
        port().addEventListener("scroll", resolve, { once: true }),
      );
      port().scrollTop = 200;
      await heard;
      return vi.waitFor(() => {
        expect(port().scrollTop).toBe(200);
        const last = inView().at(-1)!;
        // The tree draws its rows once it has heard of the scrolling.
        expect(edges(last).bottom).toBeGreaterThan(port().clientHeight - 70);
        return last;
      });
    },
    /** The terminal is there and has taken its height from the list. */
    async opened(id: string, before: number) {
      await vi.waitFor(() => {
        expect(root.querySelector(`[data-mux-pane="${id}"]`)).toBeTruthy();
        expect(port().clientHeight).toBeLessThan(before / 2);
      }, slow);
    },
    /** All of the row is in view, and only the list itself has scrolled. */
    async expectInView(id: string) {
      await vi.waitFor(() => {
        const { top, bottom } = edges(id);
        expect(top).toBeGreaterThanOrEqual(-1);
        expect(bottom).toBeLessThanOrEqual(port().clientHeight + 1);
      });
      for (let el = port().parentElement; el; el = el.parentElement) expect(el.scrollTop).toBe(0);
    },
    async [Symbol.asyncDispose]() {
      await page[Symbol.asyncDispose]();
      resetMux();
      resetTerminals();
    },
  };
}

const places = [
  ["Team", "team", 400, 1280, 860],
  ["Team", "team", 400, 1024, 700],
  ["Tree", "tree", 400, 1280, 860],
  ["Tree", "tree", 400, 1024, 700],
  ["the wide Tree", "tree", 800, 1280, 860],
  ["Models", "models", 400, 1280, 860],
] as const;

it.each(places)(
  "[parity:C4] a double click on a row in %s (%s, %i px) at %i x %i opens its terminal and leaves it in view",
  async (_, view, panel, width, height) => {
    await using list = await open(view, panel, width, height);
    const id = await list.low();
    const before = list.port().clientHeight;
    await userEvent.dblClick(list.row(id)!);
    expect(state().selectedId).toBe(id);
    await list.opened(id, before);
    await list.expectInView(id);
    // With the least scrolling: it was further down, so it ends at the lower edge.
    expect(Math.abs(list.edges(id).bottom - list.port().clientHeight)).toBeLessThan(2);
  },
);

it.each(places)(
  "[parity:C4] a terminal opened with the keyboard in %s (%s, %i px) at %i x %i leaves the row in view",
  async (_, view, panel, width, height) => {
    await using list = await open(view, panel, width, height);
    const id = await list.low();
    const before = list.port().clientHeight;
    list.row(id)!.click();
    await vi.waitFor(() => expect(list.selected()).toBe(id));
    if (view !== "tree") list.row(id)!.focus({ preventScroll: true });
    // Enter on the selected agent opens its menu.
    await userEvent.keyboard("{Enter}");
    const item = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('dialog[data-av-menu] [data-cm="term"]');
      expect(found).toBeTruthy();
      return found!;
    }, slow);
    item.focus();
    await userEvent.keyboard("{Enter}");
    await list.opened(id, before);
    await list.expectInView(id);
  },
);

it.each(places)(
  "[parity:C4] a double click on a villager beside %s (%s, %i px) at %i x %i leaves its row in view",
  async (_, view, panel, width, height) => {
    await using list = await open(view, panel, width, height);
    await zoomIn(list.canvas);
    const bounds = list.canvas.getBoundingClientRect();
    const before = list.port().clientHeight;
    const all = list.canvas
      .describe()
      .agents.flatMap(({ id, rect }) =>
        rect ? [{ id, x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }] : [],
      );
    type Place = (typeof all)[number];
    /** How far away the next one stands: a click must not hit that one. */
    const apart = (a: Place) =>
      Math.min(...all.filter((b) => b !== a).map((b) => Math.hypot(a.x - b.x, a.y - b.y)));
    const { id, ...position } = all
      .filter(
        ({ x, y }) => document.elementFromPoint(bounds.left + x, bounds.top + y) === list.canvas,
      )
      // Whose row is still out of view, or down where the terminal will be.
      .filter((one) => !list.row(one.id) || list.edges(one.id).bottom > before - 100)
      .toSorted((a, b) => apart(b) - apart(a))[0]!;
    await userEvent.dblClick(list.canvas, { position });
    expect(state().selectedId).toBe(id);
    await list.opened(id, before);
    await list.expectInView(id);
  },
);

it.each(places)(
  "[parity:C4] a terminal that opens leaves %s (%s, %i px) at %i x %i where the user has scrolled to",
  async (_, view, panel, width, height) => {
    await using list = await open(view, panel, width, height);
    const before = list.port().clientHeight;
    const select = async (id: string) => {
      await userEvent.click(list.row(id)!);
      await vi.waitFor(() => expect(list.selected()).toBe(id));
    };
    // Down, away from the first one.
    const first = list.inView()[0]!;
    await select(first);
    const at = list.port().scrollHeight - before - 20;
    list.port().scrollTop = at;
    await vi.waitFor(() => expect(list.inView()).not.toContain(first));
    openAgentTerminal(first, first);
    await list.opened(first, before);
    expect(list.port().scrollTop).toBe(at);
    // Nor does a click on another row move that one.
    const { left, top, height: room } = list.port().getBoundingClientRect();
    const other = await vi.waitFor(() => {
      const row = document.elementFromPoint(left + 60, top + room / 2)?.closest("[data-agent-id]");
      expect(row).toBeTruthy();
      return (row as HTMLElement).dataset.agentId!;
    });
    const place = list.edges(other).top;
    clickAt({ x: left + 60, y: top + room / 2 });
    await vi.waitFor(() => expect(list.selected()).toBe(other));
    expect(Math.abs(list.edges(other).top - place)).toBeLessThan(2);
    closeAgentTerminal();
    await vi.waitFor(() => expect(list.port().clientHeight).toBe(before));
    // Up, away from one further down.
    const last = await list.low();
    await select(last);
    list.port().scrollTop = 0;
    await vi.waitFor(() => expect(list.inView()).toContain(first));
    expect(list.inView()).not.toContain(last);
    openAgentTerminal(last, last);
    await list.opened(last, before);
    expect(list.port().scrollTop).toBe(0);
  },
);
