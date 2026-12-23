import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { engine, key } from "../tree/legacy.fixture";
import { ModelsView } from "./ModelsView";
import "../../index.css";

const wait = { timeout: 8_000 };

async function open(props: Partial<Parameters<typeof ModelsView>[0]> = {}, keep = false) {
  localStorage.removeItem("agentville.rank");
  if (!keep) localStorage.removeItem("agentville.models");
  const fake = engine();
  const screen = await render(<ModelsView store={fake.store} {...props} />, { router: false });
  const root = screen.container;
  await vi.waitFor(() => expect(root.textContent).toContain("Big Boss"), wait);
  const row = (name: string) =>
    root.querySelector<HTMLElement>(`tr[data-agent-id="${fake.id(name)}"]`);
  const cell = (name: string, column: number) => row(name)!.children[column]!.textContent;
  const card = (label: string) =>
    Array.from(root.querySelectorAll<HTMLElement>('[role="group"] button')).find(
      (el) => el.querySelector("strong")!.textContent === label,
    )!;
  const button = (name: RegExp) => screen.getByRole("button", { name });
  const rows = () => Array.from(root.querySelectorAll<HTMLElement>("tbody tr"));
  return {
    fake,
    root,
    row,
    cell,
    card,
    button,
    rows,
    ids: () => rows().map((el) => el.dataset.key),
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      fake[Symbol.dispose]();
    },
  };
}

const [MODEL_NOW, CONFIGURED, ROUTE, CONTEXT, CHANGED, FLAGS] = [2, 3, 4, 5, 7, 8];

it("shows a card per model in use and each row's model, route, context and flags", async () => {
  await using m = await open();
  for (const label of ["Opus 5.5 · 1M", "Sonnet 5.5", "Haiku 4.5", "GPT-6.1 Sol"])
    expect(m.card(label)).toBeDefined();
  expect(m.card("Opus 5.5 · 1M").textContent).toMatch(/\d+ agents? · \d+ live/);
  expect(m.card("Opus 5.5 · 1M").textContent).toMatch(/1 h \S+ · 24 h \S+/);
  expect(m.card("Opus 5.5 · 1M").textContent).toContain("% of 24 h tokens");
  expect(m.root.textContent).toContain("Account: personal");
  expect(m.root.textContent).toMatch(/\d+ agents · \d+ flagged/);
  expect(m.cell("Big Boss", MODEL_NOW)).toBe("Opus 5.5");
  expect(m.cell("Big Boss", CONFIGURED)).toContain("Opus 5 · 1M");
  expect(m.cell("Big Boss", FLAGS)).toBe("Mismatch");
  expect(m.cell("API Lead", CHANGED)).toMatch(/Opus 5 → Opus 5\.5 · \S+ ago/);
  expect(m.cell("API Lead", CONTEXT)).toContain("850k / 1M");
  expect(m.cell("API Lead", CONFIGURED)).toContain("high");
  expect(m.cell("API Lead", FLAGS)).toBe("Context 85%");
  expect(m.cell("DB Lead", ROUTE)).toBe("Pool");
  expect(m.cell("DB Lead", FLAGS)).toBe("Still on pool");
  expect(m.cell("reviewer", CONFIGURED)).toBe("Inherits");
  expect(m.cell("test-engineer", MODEL_NOW)).toBe("Sonnet 5.5");
  expect(m.row("Big Boss")!.getAttribute("aria-level")).toBe("2");
  expect(m.row("API Lead")!.getAttribute("aria-level")).toBe("3");
  expect(m.row("test-engineer")!.getAttribute("aria-level")).toBe("4");
  expect(m.row("Docs Lead")).toBeNull();
  await m.button(/^Show resting \(\d+\)$/).click();
  expect(m.row("Docs Lead")).not.toBeNull();
  await m.button(/^Hide resting/).click();
  expect(m.row("Docs Lead")).toBeNull();
});

it("filters by card, keeps ancestors and order, and remembers the filter", async () => {
  let before: Array<string | undefined>;
  {
    await using m = await open();
    before = m.ids();
    m.fake.payload.agents.agents.reverse();
    const polls = m.fake.polls.models;
    await vi.waitFor(() => expect(m.fake.polls.models).toBeGreaterThan(polls + 1), wait);
    expect(m.ids()).toEqual(before);
    m.card("Sonnet 5.5").click();
    await vi.waitFor(() => expect(m.card("Sonnet 5.5").getAttribute("aria-pressed")).toBe("true"));
    expect(m.row("CI Lead")).not.toBeNull();
    expect(m.row("Research options")).toBeNull();
    expect(m.row("Big Boss")!.className).toContain("opacity-60");
    expect(m.root.textContent).toContain("Sonnet 5.5 ×");
  }
  await using again = await open({}, true);
  expect(again.card("Sonnet 5.5").getAttribute("aria-pressed")).toBe("true");
  await again.button(/×$/).click();
  expect(again.row("Research options")).not.toBeNull();
});

it("shows a reply on another model without a reload", async () => {
  await using m = await open();
  expect(m.cell("Explain the build", MODEL_NOW)).toBe("Opus 5.5");
  const record = m.fake.payload.models.agents.find((r) => r.id === m.fake.id("Explain the build"))!;
  Object.assign(record, {
    now: { id: "claude-sonnet-5-5", label: "Sonnet 5.5", at: m.fake.payload.models.serverTime },
    history: [
      {
        at: m.fake.payload.models.serverTime,
        from: "claude-opus-5-5",
        to: "claude-sonnet-5-5",
        fromLabel: "Opus 5.5",
        toLabel: "Sonnet 5.5",
      },
    ],
  });
  await vi.waitFor(() => expect(m.cell("Explain the build", MODEL_NOW)).toBe("Sonnet 5.5"), wait);
  expect(m.cell("Explain the build", CHANGED)).toContain("Opus 5.5 → Sonnet 5.5");
});

it("moves, folds, selects and opens the menu from the keyboard", async () => {
  const onSelect = vi.fn();
  const onMenu = vi.fn();
  await using m = await open({ onSelect, onMenu });
  const press = async (name: string, expected: () => void, init: KeyboardEventInit = {}) => {
    key(document.activeElement, name, init);
    await vi.waitFor(expected);
  };
  const at = (i: number) => () => expect(document.activeElement).toBe(m.rows()[i]);
  expect(m.rows().filter((el) => el.tabIndex === 0)).toHaveLength(1);
  m.rows()[0]!.focus();
  await press("ArrowDown", at(1));
  await press("ArrowUp", at(0));
  await press("End", () => expect(document.activeElement).toBe(m.rows().at(-1)));
  await press("Home", at(0));
  const total = m.rows().length;
  await press("ArrowLeft", () => expect(m.rows().length).toBeLessThan(total));
  await press("ArrowRight", () => expect(m.rows()).toHaveLength(total));
  await press("ArrowRight", at(1));
  // Right steps into an open row; Left folds it, then climbs to its parent.
  const boss = m.row("Big Boss")!;
  const group = m.rows().find((el) => !el.dataset.agentId && el.textContent!.includes("demo-app"))!;
  group.focus();
  await press("ArrowRight", () => expect(document.activeElement).not.toBe(group));
  while (document.activeElement !== boss) {
    const from = document.activeElement;
    await press("ArrowDown", () => expect(document.activeElement).not.toBe(from));
  }
  await press("ArrowRight", () => expect(document.activeElement).not.toBe(boss));
  expect(document.activeElement!.getAttribute("aria-level")).toBe("3");
  await press("ArrowLeft", () => expect(document.activeElement).toBe(boss));
  await press("ArrowLeft", () => expect(boss.getAttribute("aria-expanded")).toBe("false"));
  await press("ArrowLeft", () => expect(document.activeElement).toBe(group));
  await press("ArrowDown", () => expect(document.activeElement).not.toBe(group));
  await press("Enter", () => expect(onSelect).toHaveBeenCalledOnce());
  await press(" ", () => expect(onSelect).toHaveBeenCalledTimes(2));
  await press("F10", () => expect(onMenu).toHaveBeenCalledOnce(), { shiftKey: true });
  await press("ContextMenu", () => expect(onMenu).toHaveBeenCalledTimes(2));
});
