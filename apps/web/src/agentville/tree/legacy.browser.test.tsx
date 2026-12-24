import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { clickAt, middle } from "../clicks.fixture";
import { inTheme, lowestContrast } from "../panel/contrast.fixture";
import { AgentTree } from "./AgentTree";
import { engine, key } from "./legacy.fixture";
import "../../index.css";
import "../panel/panel.css";

const wait = { timeout: 8_000 };

async function open(width: number, props: Partial<Parameters<typeof AgentTree>[0]> = {}) {
  localStorage.removeItem("agentville.rank");
  const fake = engine();
  const host = (more: typeof props = {}) => (
    <div data-av-panel="" style={{ width, height: 700 }}>
      <AgentTree store={fake.store} {...props} {...more} />
    </div>
  );
  const screen = await render(host(), { router: false });
  const root = screen.container;
  await vi.waitFor(() => expect(root.textContent).toContain("Big Boss"), wait);
  const tree = root.querySelector<HTMLElement>('[role="tree"]')!;
  const items = () => Array.from(root.querySelectorAll<HTMLElement>('[role="treeitem"]'));
  const card = (name: string) =>
    root.querySelector<HTMLElement>(`[data-agent-id="${fake.id(name)}"]`);
  const head = (name: string) => items().find((el) => el.textContent!.startsWith(name))!;
  const focused = () => document.getElementById(tree.getAttribute("aria-activedescendant")!)!;
  const button = (name: string) => screen.getByRole("button", { name });
  // A click moves the tree's focus with a render; a key pressed before it would act on the old item.
  const click = async (name: string) => {
    card(name)!.click();
    await vi.waitFor(() => expect(focused()).toBe(card(name)));
  };
  return {
    fake,
    screen,
    root,
    tree,
    items,
    card,
    head,
    focused,
    button,
    click,
    rerender: (more: typeof props) => screen.rerender(host(more)),
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      fake[Symbol.dispose]();
    },
  };
}

it("draws the chart: boss over leads, orthogonal connectors, Solo last, age on cards", async () => {
  await using t = await open(960);
  expect(t.card("Big Boss")!.getAttribute("aria-level")).toBe("2");
  const lead = t.card("API Lead")!;
  expect(lead.getAttribute("aria-level")).toBe("3");
  expect(lead.getBoundingClientRect().top).toBeGreaterThan(
    t.card("Big Boss")!.getBoundingClientRect().bottom,
  );
  for (const segment of t.root
    .querySelector("path[stroke]")!
    .getAttribute("d")!
    .match(/M[^M]+/g)!) {
    const [x1, y1, x2, y2] = segment.match(/-?[\d.]+/g)!.map(Number);
    expect(x1 === x2 || y1 === y2).toBe(true);
  }
  const heads = t.items().filter((el) => !el.dataset.agentId);
  expect(heads.some((el) => el.textContent!.startsWith("demo-app"))).toBe(true);
  expect(heads.at(-1)!.textContent).toContain("Solo");
  expect(t.card("Big Boss")!.textContent).toMatch(/waiting · (<1m|\d+[mhd]) · boss/i);
});

it("shows each card's state by icon, edge and words, and tints the ones in trouble", async () => {
  await page.viewport(1600, 900);
  await using t = await open(1600);
  t.fake.payload.agents.agents.push({
    ...t.fake.payload.agents.agents.find((a) => a.name === "DB Lead")!,
    id: "asks",
    name: "Asks",
    prompt: "permission",
    color: "red",
  } as never);
  // An agent's own colour tints its card at the right, where a long age ends.
  for (const agent of t.fake.payload.agents.agents)
    if (/^(CI|API|Docs) Lead$/.test(agent.name)) Object.assign(agent, { color: "red", since: 0 });
  await vi.waitFor(() => expect(t.card("Asks")).not.toBeNull(), wait);
  t.card("Big Boss")!.querySelector<HTMLElement>("button[aria-expanded]")!.click();
  await vi.waitFor(() => expect(t.card("Docs Lead")).not.toBeNull());

  const state = (name: string) => {
    const card = t.card(name)!;
    const { borderLeftColor, backgroundColor } = getComputedStyle(card);
    const status = card.querySelector<HTMLElement>("[data-av-l2]")!;
    // Written as the panel writes them: "Needs you", not "Needs You".
    expect(getComputedStyle(status).textTransform).toBe("none");
    return {
      icon: card.querySelector('[data-av-px="icon"]')!.getAttribute("data-av-tone"),
      words: status.textContent!.split(" · ")[0],
      edge: borderLeftColor,
      background: backgroundColor,
    };
  };
  const names = ["Fix lint", "Asks", "DB Lead", "CI Lead", "API Lead", "Docs Lead"];
  const states = names.map(state);
  expect(states.map((s) => s.icon)).toEqual([
    "error",
    "prompt",
    "stalled",
    "waiting",
    "building",
    "resting",
  ]);
  expect(states.map((s) => s.words)).toEqual([
    "Error",
    "Needs a click",
    "Needs you",
    "Waiting",
    "Building",
    "Resting",
  ]);
  expect(new Set(states.map((s) => s.edge)).size).toBe(6);
  // Three tints of their own, and one plain card colour for the rest.
  expect(new Set(states.map((s) => s.background)).size).toBe(4);
  expect(states[3]!.background).toBe(states[5]!.background);

  for (const theme of ["light", "dark"] as const) {
    using _theme = inTheme(theme);
    for (const name of names) {
      const { ratio, text } = await lowestContrast(t.card(name)!);
      expect(ratio, `${name}, ${theme}: ${text}`).toBeGreaterThan(4.5);
    }
  }

  // Selecting one keeps its tint; the project's heading counts who is awake.
  await t.click("DB Lead");
  await vi.waitFor(() => expect(t.card("DB Lead")!.getAttribute("aria-selected")).toBe("true"));
  expect(state("DB Lead")).toEqual(states[2]);
  expect(t.head("demo-app").querySelector('[data-av-tt="stalled"]')!.textContent).toContain("2");
});

it("folds resting reports into pills and teams on request", async () => {
  await using t = await open(960);
  expect(t.card("Docs Lead")).toBeNull();
  const pill = () => t.card("Big Boss")!.querySelector<HTMLElement>("button[aria-expanded]")!;
  expect(pill().textContent).toBe("+1 resting");
  pill().click();
  await vi.waitFor(() => expect(t.card("Docs Lead")).not.toBeNull());
  expect(pill().textContent).toBe("− resting");
  const fold = () => t.card("API Lead")!.querySelector<HTMLElement>("button[aria-label]")!;
  fold().click();
  await vi.waitFor(() => expect(t.card("reviewer")).toBeNull());
  expect(fold().textContent).toBe("+2");
  expect(t.card("API Lead")!.getAttribute("aria-expanded")).toBe("false");
  fold().click();
  await vi.waitFor(() => expect(t.card("reviewer")).not.toBeNull());
  await t.button("Collapse to live").click();
  expect(t.card("Docs Lead")).toBeNull();
  expect(t.card("Old question")).toBeNull();
  await t.button("Expand all").click();
  await vi.waitFor(() => expect(t.card("Old question")).not.toBeNull());
  expect(t.card("Docs Lead")).not.toBeNull();
  expect(t.root.textContent).toMatch(/(\d+) of \1 shown/);
});

it("click selects, double-click activates, right-click and a second Enter open the menu", async () => {
  const onSelect = vi.fn();
  const onActivate = vi.fn();
  const onMenu = vi.fn();
  await using t = await open(960, { onSelect, onActivate, onMenu });
  t.card("DB Lead")!.click();
  await vi.waitFor(() => expect(t.card("DB Lead")!.getAttribute("aria-selected")).toBe("true"));
  expect(onSelect).toHaveBeenCalledOnce();
  expect(onMenu).not.toHaveBeenCalled();
  t.card("Big Boss")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  expect(onMenu.mock.lastCall![0].name).toBe("Big Boss");
  t.card("test-engineer")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(onActivate.mock.lastCall![0].name).toBe("test-engineer");
  onMenu.mockClear();
  key(t.tree, "F10", { shiftKey: true });
  expect(onMenu.mock.lastCall![0].name).toBe("DB Lead");
  key(t.tree, "Enter");
  expect(onMenu).toHaveBeenCalledTimes(2);
});

it("moves through the chart with the keyboard", async () => {
  await using t = await open(960);
  const boss = () => t.card("Big Boss")!;
  const press = async (name: string, expected: () => void) => {
    key(t.tree, name);
    await vi.waitFor(expected);
  };
  await t.click("Big Boss");
  await press("ArrowDown", () => expect(t.focused().getAttribute("aria-level")).toBe("3"));
  const first = t.focused();
  expect(first.getAttribute("aria-posinset")).toBe("1");
  await press("ArrowRight", () => expect(t.focused().getAttribute("aria-posinset")).toBe("2"));
  await press("ArrowLeft", () => expect(t.focused()).toBe(first));
  await press("ArrowUp", () => expect(t.focused()).toBe(boss()));
  await press("ArrowUp", () => expect(t.focused().textContent).toContain("demo-app"));
  await press("End", () => expect(t.focused().textContent).toContain("Solo"));
  await press("Home", () => expect(t.focused().textContent).toContain("demo-app"));
  await t.click("Big Boss");
  await press(" ", () => expect(boss().getAttribute("aria-expanded")).toBe("false"));
  // Down unfolds a folded team and lands on its first report.
  await press("ArrowDown", () => expect(t.focused().getAttribute("aria-level")).toBe("3"));
  expect(boss().getAttribute("aria-expanded")).toBe("true");
});

it("keeps pills, folds, focus, elements and order across polls", async () => {
  await using t = await open(960);
  t.card("Big Boss")!.querySelector<HTMLElement>("button[aria-expanded]")!.click();
  await vi.waitFor(() => expect(t.card("Docs Lead")).not.toBeNull());
  t.card("API Lead")!.querySelector<HTMLElement>("button[aria-label]")!.click();
  await vi.waitFor(() => expect(t.card("reviewer")).toBeNull());
  t.card("Big Boss")!.click();
  const element = t.card("Big Boss");
  const layout = () =>
    t
      .items()
      .map((el) => `${el.dataset.agentId}@${el.style.left},${el.style.top}`)
      .sort()
      .join();
  const before = layout();
  t.fake.payload.agents.agents.reverse();
  const polls = t.fake.polls.agents;
  await vi.waitFor(() => expect(t.fake.polls.agents).toBeGreaterThan(polls + 1), wait);
  expect(layout()).toBe(before);
  expect(t.card("Big Boss")).toBe(element);
  expect(t.focused()).toBe(element);
  expect(t.card("reviewer")).toBeNull();
});

it("search keeps the chain of command with dimmed ancestors", async () => {
  await using t = await open(960);
  await t.rerender({ matches: (a) => a.name === "test-engineer" });
  await vi.waitFor(() => expect(t.root.textContent).toContain("3 shown · 1 match"));
  expect(t.card("test-engineer")!.className).not.toContain("opacity-60");
  expect(t.card("API Lead")!.className).toContain("opacity-60");
  expect(t.card("Big Boss")!.className).toContain("opacity-60");
  expect(t.card("DB Lead")).toBeNull();
  await t.rerender({});
  await vi.waitFor(() => expect(t.card("DB Lead")).not.toBeNull());
});

it("gives a narrow screen an indented outline that the arrows walk", async () => {
  await using t = await open(390);
  expect(t.root.querySelector("path[stroke]")).toBeNull();
  const x = (name: string) => t.card(name)!.getBoundingClientRect().left;
  expect(t.card("test-engineer")!.getAttribute("aria-level")).toBe("4");
  expect(x("API Lead")).toBeGreaterThan(x("Big Boss"));
  expect(x("test-engineer")).toBeGreaterThan(x("API Lead"));
  expect(t.tree.scrollWidth).toBeLessThanOrEqual(t.tree.clientWidth);
  const boss = () => t.card("Big Boss")!;
  const press = async (name: string, expected: () => void) => {
    key(t.tree, name);
    await vi.waitFor(expected);
  };
  await t.click("Big Boss");
  await press("ArrowDown", () => expect(t.focused().getAttribute("aria-level")).toBe("3"));
  const first = t.focused();
  // Left on a report with nothing under it goes to its parent.
  if (!first.hasAttribute("aria-expanded"))
    await press("ArrowLeft", () => expect(t.focused()).toBe(boss()));
  await t.click("Big Boss");
  await press("ArrowLeft", () => expect(boss().getAttribute("aria-expanded")).toBe("false"));
  await press("ArrowRight", () => expect(boss().getAttribute("aria-expanded")).toBe("true"));
});

it.each([390, 960])(
  "a click on a node cut off at an edge leaves the tree where it is, at %i px; the keys still scroll",
  async (width) => {
    // A click lands only on what the window shows.
    await page.viewport(1280, 800);
    await using t = await open(width);
    const lead = () => t.card("API Lead")!;
    const top = Number.parseFloat(lead().style.top);
    (t.root.firstElementChild as HTMLElement).style.height = "160px";
    await vi.waitFor(() => expect(t.tree.clientHeight).toBeLessThan(160));
    const fold = () => lead().querySelector<HTMLElement>("button[aria-label]")!;
    for (const edge of ["lower", "upper"]) {
      key(t.tree, "Home");
      await vi.waitFor(() => expect(t.focused().textContent).toContain("demo-app"));
      // 35 of its 50 px are in view, with its name and its fold button.
      const at = edge === "lower" ? top + 35 - t.tree.clientHeight : top + 15;
      expect(at).toBeGreaterThan(0);
      t.tree.scrollTop = at;
      expect(t.tree.scrollTop).toBe(at);
      await vi.waitFor(() => expect(lead()).not.toBeNull());

      clickAt(middle(lead()));
      await vi.waitFor(() => expect(t.focused()).toBe(lead()));
      expect(t.tree.scrollTop, `a click at the ${edge} edge`).toBe(at);
      for (const expanded of ["false", "true"]) {
        clickAt(middle(fold()));
        await vi.waitFor(() => expect(lead().getAttribute("aria-expanded")).toBe(expanded));
        expect(t.tree.scrollTop, `its fold button at the ${edge} edge`).toBe(at);
      }
      expect(t.focused()).toBe(lead());
    }
    // The next key goes on from there, to a node above the edge (its boss in the chart, the row
    // before it in the outline), and brings it into view.
    key(t.tree, "ArrowUp");
    const above = () => Number.parseFloat(t.focused().style.top);
    await vi.waitFor(() => expect(above()).toBeLessThan(top));
    const [box, port] = [t.focused().getBoundingClientRect(), t.tree.getBoundingClientRect()];
    expect(box.top).toBeGreaterThanOrEqual(port.top);
    expect(box.bottom).toBeLessThanOrEqual(port.bottom);
  },
);

it("zooms with the buttons, keys and ctrl+wheel, fits, and pans by dragging", async () => {
  await using t = await open(960);
  const world = () => t.tree.firstElementChild!.firstElementChild as HTMLElement;
  const scale = () => Number(/scale\(([\d.]+)\)/.exec(world().style.transform)![1]);
  const zoomed = async (check: (value: number) => void) => vi.waitFor(() => check(scale()));
  await t.button("Zoom in").click();
  await zoomed((value) => expect(value).toBe(1.25));
  await t.button("Zoom out").click();
  await zoomed((value) => expect(value).toBe(1));
  key(t.tree, "+");
  await zoomed((value) => expect(value).toBe(1.25));
  t.tree.dispatchEvent(
    new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, bubbles: true, cancelable: true }),
  );
  await zoomed((value) => expect(value).toBeGreaterThan(1.25));
  await t.button("Fit").click();
  await zoomed((value) => expect(value).toBeLessThanOrEqual(1));
  for (let i = 0; i < 8; i++) key(t.tree, "+");
  await zoomed((value) => expect(value).toBe(2));
  // A big team still fits, down to 15 %.
  const { agents } = t.fake.payload.agents;
  const lead = agents.find((a) => a.name === "CI Lead")!;
  for (let i = 0; i < 20; i++) agents.push({ ...lead, id: `more-${i}`, name: `More ${i}` });
  await vi.waitFor(() => expect(t.tree.scrollWidth).toBeGreaterThan(8_000), wait);
  await t.button("Fit").click();
  await zoomed((value) => expect(value).toBeLessThan(0.35));
  expect(t.tree.scrollWidth).toBeLessThanOrEqual(t.tree.clientWidth);
  for (let i = 0; i < 4; i++) key(t.tree, "-");
  await zoomed((value) => expect(value).toBe(0.15));
  for (let i = 0; i < 14; i++) key(t.tree, "+");
  await zoomed((value) => expect(value).toBe(2));
  t.tree.scrollTo(0, 0);
  // A synthetic pointer can't be captured, so the capture call is stubbed.
  t.tree.setPointerCapture = () => {};
  const pointer = (type: string, x: number, y: number) =>
    t.tree.dispatchEvent(
      new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, pointerId: 1 }),
    );
  pointer("pointerdown", 500, 400);
  pointer("pointermove", 400, 340);
  expect([t.tree.scrollLeft, t.tree.scrollTop]).toEqual([100, 60]);
});

it("measures without resizing its own observed box", async () => {
  const errors: string[] = [];
  const onError = (event: ErrorEvent) => errors.push(event.message);
  window.addEventListener("error", onError);
  try {
    await using t = await open(960);
    const host = t.root.firstElementChild as HTMLElement;
    for (const width of [360, 960, 300, 700]) {
      host.style.width = `${width}px`;
      await vi.waitFor(() =>
        expect(t.root.querySelector("path[stroke]") === null).toBe(width < 640),
      );
    }
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener("error", onError);
  }
});
