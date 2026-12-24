/**
 * The split view in a real browser (B12–B15), ports of Agentville's `e2e/mux.spec.mjs` and
 * `e2e/mux-drag.spec.mjs`: drop to split, Ghostty's keys, dividers, swapping panes, pop-out,
 * plain panes and observers. The engine and its actions are in-page fakes; nothing opens a window.
 */
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AppSidebarLayout } from "../../components/AppSidebarLayout";
import { SidebarInset } from "../../components/ui/sidebar";
import { clickAt, LOOKED, middle, strayClick } from "../clicks.fixture";
import { replaySnapshot } from "../village/replay.fixture";
import { acquireTerminal, configureTerminals, resetTerminals } from "../terminal/registry";
import { createFakeEngine } from "../terminal/testing/fakeEngine";
import { configureEngineActions, type EngineActions } from "./actions";
import { setAgentDragData } from "./drag";
import { leaves } from "./model";
import { MuxStage } from "./MuxStage";
import { openAgentTerminal, panePoppedOut, resetMux, splitPane, swapPanes, useMux } from "./store";
import "../../index.css";

const mac = isMacPlatform(navigator.platform);
/** Ghostty's split keys as Playwright key strings, for this host. */
const KEYS = {
  right: mac
    ? "{Meta>}{Alt>}{ArrowRight}{/Alt}{/Meta}"
    : "{Control>}{Alt>}{ArrowRight}{/Alt}{/Control}",
  next: mac ? "{Meta>}]{/Meta}" : "{Control>}{Shift>}]{/Shift}{/Control}",
  nudgeRight: mac
    ? "{Meta>}{Control>}{ArrowRight}{/Control}{/Meta}"
    : "{Control>}{Shift>}{ArrowRight}{/Shift}{/Control}",
  equalize: mac ? "{Meta>}{Control>}={/Control}{/Meta}" : "{Control>}{Shift>}={/Shift}{/Control}",
  close: mac ? "{Meta>}{Shift>}w{/Shift}{/Meta}" : "{Control>}{Shift>}w{/Shift}{/Control}",
};

/** As long as the engine lets a name be. */
const LONG_NAME =
  "Billing Lead of the night shift, who also answers for refunds and late invoices.";

const agent = (id: string, name: string) => ({
  ...replaySnapshot().agents[0]!,
  id,
  name,
  harness: "claude-code",
  owner: "agentville",
  provider: "anthropic",
  t3: null,
  kind: "job",
});

/** A fake engine, fake engine actions and an agents snapshot, for one test. */
function stageFixture(terminal: string | null = "ghostty") {
  const fake = createFakeEngine();
  configureTerminals({ transport: fake.transport });
  const calls: Array<{ readonly action: string; readonly body: unknown }> = [];
  const plain: Array<{ id: string; kind: string; title: string; cwd: null; agentId: null }> = [];
  const actions: EngineActions = {
    popout: async (id) => {
      calls.push({ action: "popout", body: id });
      return { _tag: "Done", value: { ok: true, terminal: "ghostty", closed: true } };
    },
    popoutLayout: async (body) => {
      calls.push({ action: "popoutLayout", body });
      return {
        _tag: "Done",
        value: {
          ok: true,
          terminal: "ghostty",
          panes: leaves(body.layout as never).length,
          closed: [],
        },
      };
    },
    openPlain: async (kind) => {
      const id = `shell:${kind}-${plain.length}`;
      plain.push({ id, kind, title: `Shell — ~`, cwd: null, agentId: null });
      calls.push({ action: "openPlain", body: kind });
      return { _tag: "Done", value: { id, kind, name: "Shell — ~", cwd: null } };
    },
    openObserver: async (target) => {
      calls.push({ action: "openObserver", body: target });
      return { _tag: "Done", value: { id: "shell:observer", name: "Observer · Alpha", target } };
    },
    end: async (id) => {
      calls.push({ action: "end", body: id });
    },
  };
  configureEngineActions(actions);
  const snapshot = {
    ...replaySnapshot(),
    agents: [agent("a", "Alpha"), agent("b", "Beta"), agent("c", "Gamma"), agent("d", LONG_NAME)],
    open: { terminal },
    term: { available: true, running: [], plain },
  };
  const original = window.fetch.bind(window);
  const request = vi
    .spyOn(window, "fetch")
    .mockImplementation((url, options) =>
      String(url) === "/api/agentville/agents"
        ? Promise.resolve(Response.json(snapshot))
        : original(url, options),
    );
  return {
    fake,
    calls,
    [Symbol.dispose]: () => {
      request.mockRestore();
      resetMux();
      resetTerminals();
      configureEngineActions(null);
    },
  };
}

async function renderStage() {
  // Drops and drags find panes by point, and only points inside the viewport hit anything.
  await page.viewport(1100, 700);
  const container = document.createElement("div");
  container.style.cssText = "width: 1000px; height: 600px; display: flex; flex-direction: column;";
  return render(<MuxStage />, { container, router: false });
}

const pane = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`[data-mux-pane="${id}"]`)!;

const live = (fake: ReturnType<typeof createFakeEngine>, id: string) =>
  vi.waitFor(() => expect(fake.socket(id)?.readyState).toBe(1), { timeout: 5000 });

/** An agent dragged from a list and dropped at a point of `target`'s pane (fractions of it). */
async function dropAgent(root: HTMLElement, id: string, target: string, fx: number, fy: number) {
  const r = pane(root, target).getBoundingClientRect();
  const at = { clientX: r.left + fx * r.width, clientY: r.top + fy * r.height };
  const data = new DataTransfer();
  setAgentDragData(data, id);
  const over = new DragEvent("dragover", {
    dataTransfer: data,
    bubbles: true,
    cancelable: true,
    ...at,
  });
  pane(root, target).dispatchEvent(over);
  const zone = await vi.waitFor(() => {
    const shownZone = root.querySelector<HTMLElement>("[data-mux-drop]");
    if (!shownZone) throw new Error("no drop zone yet");
    return shownZone;
  });
  const shown = { side: zone.dataset.muxDrop ?? null, label: zone.textContent };
  pane(root, target).dispatchEvent(
    new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true, ...at }),
  );
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toContain(id));
  return { accepted: over.defaultPrevented, ...shown };
}

/** Alpha on the left, Beta on the right with the keyboard. */
async function openTwo(env: ReturnType<typeof stageFixture>, root: HTMLElement) {
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  await dropAgent(root, "b", "a", 0.9, 0.5);
  await live(env.fake, "b");
  await typesInto(env, root, "b");
}

/** The keyboard and the highlight are in that pane: a key arrives in its session and no other. */
async function typesInto(env: ReturnType<typeof stageFixture>, root: HTMLElement, id: string) {
  await vi.waitFor(() => expect(pane(root, id).contains(document.activeElement)).toBe(true));
  const typed = () =>
    Object.fromEntries(["a", "b", "c"].map((one) => [one, env.fake.socket(one)?.typed.join("")]));
  const before = typed();
  await userEvent.keyboard("x");
  await vi.waitFor(() => expect(typed()).toEqual({ ...before, [id]: `${before[id]}x` }));
  expect(useMux.getState().focus).toBe(id);
  expect(pane(root, id).dataset.focused).toBe("");
}

/** Something outside the terminals that has the keyboard, as a pressed row of the list has. */
function elsewhere(html: string) {
  const box = document.body.appendChild(document.createElement("div"));
  box.innerHTML = html;
  const holder = box.querySelector<HTMLElement>("button, input")!;
  holder.focus();
  return { holder, [Symbol.dispose]: () => box.remove() };
}

/** A pane's bar dragged onto another pane with the real pointer. */
async function dragBar(root: HTMLElement, from: string, to: string) {
  const bar = pane(root, from).querySelector<HTMLElement>("[data-mux-bar]")!;
  await userEvent.hover(bar, { position: { x: 30, y: 8 } });
  await commands.pointerDown();
  await userEvent.hover(pane(root, to));
  await vi.waitFor(() =>
    expect(root.querySelector<HTMLElement>("[data-mux-drop]")?.dataset.muxTarget).toBe(to),
  );
}

it("dropping an agent on a pane splits it on the nearest edge; the first pane is not re-attached", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  const drop = await dropAgent(screen.container, "b", "a", 0.9, 0.5);
  expect(drop).toEqual({ accepted: true, side: "right", label: "Split right" });
  await live(env.fake, "b");
  expect(leaves(useMux.getState().layout)).toEqual(["a", "b"]);
  expect(useMux.getState().focus).toBe("b");
  expect((await dropAgent(screen.container, "c", "b", 0.5, 0.95)).side).toBe("bottom");
  await live(env.fake, "c");
  expect(useMux.getState().layout).toMatchObject({ dir: "row", b: { dir: "column" } });
  expect(env.fake.opens.filter((open) => open.agentId === "a")).toHaveLength(1);
  const a = pane(screen.container, "a").getBoundingClientRect();
  const b = pane(screen.container, "b").getBoundingClientRect();
  expect(a.right).toBeLessThanOrEqual(b.left);
});

it("Ghostty's keys move the focus, the dividers and close a pane; nothing reaches the PTY", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  await dropAgent(screen.container, "b", "a", 0.9, 0.5);
  await live(env.fake, "b");
  await userEvent.click(pane(screen.container, "a"));
  await vi.waitFor(() => expect(useMux.getState().focus).toBe("a"));
  await userEvent.keyboard(KEYS.right);
  await vi.waitFor(() => expect(useMux.getState().focus).toBe("b"));
  await userEvent.keyboard(KEYS.next);
  await vi.waitFor(() => expect(useMux.getState().focus).toBe("a"));
  await userEvent.keyboard(KEYS.nudgeRight);
  await vi.waitFor(() => expect(useMux.getState().layout).toMatchObject({ ratio: 0.55 }));
  await userEvent.keyboard(KEYS.equalize);
  await vi.waitFor(() => expect(useMux.getState().layout).toMatchObject({ ratio: 0.5 }));
  await userEvent.keyboard(KEYS.close);
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["b"]));
  expect(useMux.getState().focus).toBe("b");
  expect(env.fake.socket("a")!.typed).toEqual([]);
  expect(env.fake.socket("b")!.typed).toEqual([]);
  // Alone again, the same keys are the terminal's: Ctrl+Shift+] is sent, ⌘] sends nothing.
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(screen.container.querySelector("textarea")),
  );
  await userEvent.keyboard(`${KEYS.next}x`);
  await vi.waitFor(() =>
    expect(env.fake.socket("b")!.typed.join("")).toMatch(mac ? /^x$/ : /^[^x]+x$/),
  );
});

/** The stage at the bottom of the app's real shell: its sidebar, rail and window shortcuts. */
async function renderInShell() {
  await page.viewport(1100, 700);
  return render(
    <AppSidebarLayout>
      <SidebarInset className="h-dvh min-w-0 overflow-hidden">
        <div className="h-64" />
        <MuxStage />
      </SidebarInset>
    </AppSidebarLayout>,
  );
}

it("[parity:B12] in the app, ⌘[ and ⌘] cycle the panes and never navigate", async () => {
  using env = stageFixture();
  using platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  using back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  using forward = vi.spyOn(window.history, "forward").mockImplementation(() => {});
  await using screen = await renderInShell();
  const keyboardIn = (id: string) =>
    vi.waitFor(() =>
      expect(pane(screen.container, id).contains(document.activeElement)).toBe(true),
    );
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  await keyboardIn("a");
  // One pane: both keys are the terminal's, which sends nothing with ⌘.
  await userEvent.keyboard("{Meta>}[[{/Meta}");
  await userEvent.keyboard("{Meta>}]{/Meta}x");
  expect(useMux.getState().focus).toBe("a");
  await vi.waitFor(() => expect(env.fake.socket("a")!.typed.join("")).toBe("x"));
  await dropAgent(screen.container, "b", "a", 0.9, 0.5);
  await live(env.fake, "b");
  await keyboardIn("b");
  await userEvent.keyboard("{Meta>}]{/Meta}");
  await keyboardIn("a");
  await userEvent.keyboard("{Meta>}[[{/Meta}");
  await keyboardIn("b");
  expect(back).not.toHaveBeenCalled();
  expect(forward).not.toHaveBeenCalled();
  // Outside a terminal they are the app's again.
  (document.activeElement as HTMLElement).blur();
  await userEvent.keyboard("{Meta>}[[{/Meta}");
  expect(back).toHaveBeenCalledTimes(1);
  expect(platform).toHaveBeenCalled();
});

it("[parity:B11] a drag from the terminal's first column selects text; the sidebar's rail still resizes", async () => {
  using env = stageFixture();
  await using screen = await renderInShell();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  const terminal = acquireTerminal("a").terminal!;
  const box = terminal.canvas.getBoundingClientRect();
  const sidebar = screen.container.querySelector<HTMLElement>("[data-slot='sidebar-container']")!;
  const right = () => Math.round(sidebar.getBoundingClientRect().right);
  const drag = async (from: number, to: number, y: number) => {
    await userEvent.hover(document.body, { position: { x: from, y }, force: true });
    await commands.pointerDown();
    await userEvent.hover(document.body, { position: { x: to, y }, force: true });
    await commands.pointerUp();
  };
  const edge = right();
  const line = Math.round(box.top + 12);
  expect(Math.round(box.left)).toBe(edge);
  await drag(edge + 2, edge + 60, line);
  await vi.waitFor(() => expect(terminal.getSelection()).toMatch(/^fake/));
  expect(right()).toBe(edge);
  // Beside the terminal the rail's half inside the sidebar resizes; above it, both halves do.
  await drag(edge - 4, edge + 36, line);
  await vi.waitFor(() => expect(right()).toBe(edge + 40));
  await drag(edge + 44, edge + 64, 100);
  await vi.waitFor(() => expect(right()).toBe(edge + 60));
});

it("a divider drags and moves with the arrow keys", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  await dropAgent(screen.container, "b", "a", 0.9, 0.5);
  await live(env.fake, "b");
  // The new pane takes the keyboard once attached; only then can the divider have it.
  await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("TEXTAREA"));
  const divider = screen.container.querySelector<HTMLElement>("[data-mux-divider]")!;
  expect(divider.getAttribute("aria-valuenow")).toBe("50");
  divider.focus();
  await userEvent.keyboard("{ArrowLeft}");
  await vi.waitFor(() => expect(divider.getAttribute("aria-valuenow")).toBe("45"));
  await userEvent.keyboard("{ArrowUp}"); // across its axis: nothing
  expect(divider.getAttribute("aria-valuenow")).toBe("45");
  const grid = screen.container.querySelector<HTMLElement>("[data-mux-grid]")!;
  const box = grid.getBoundingClientRect();
  await userEvent.hover(divider);
  await commands.pointerDown();
  await userEvent.hover(grid, {
    position: { x: Math.round(box.width * 0.3), y: Math.round(box.height / 2) },
  });
  await commands.pointerUp();
  await vi.waitFor(() => expect(Number(divider.getAttribute("aria-valuenow"))).toBeLessThan(35));
});

it("dragging a pane's bar onto another swaps them; both sessions stay attached", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  await openTwo(env, screen.container);
  await dragBar(screen.container, "a", "b");
  expect(screen.container.querySelector("[data-mux-drop]")?.textContent).toBe("Swap with Beta");
  await commands.pointerUp();
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["b", "a"]));
  expect(screen.container.querySelector("[data-mux-drop]")).toBeNull();
  expect(env.fake.opens.map((open) => open.agentId)).toEqual(["a", "b"]);
  expect(env.fake.socket("a")!.readyState).toBe(1);
});

it.each([
  { dragged: "a", other: "b" },
  { dragged: "b", other: "a" },
])(
  "finding T29: a swap by the bar of $dragged leaves the keyboard in $dragged",
  async ({ dragged, other }) => {
    using env = stageFixture();
    await using screen = await renderStage();
    await openTwo(env, screen.container);
    await dragBar(screen.container, dragged, other);
    await commands.pointerUp();
    await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["b", "a"]));
    await typesInto(env, screen.container, dragged);
    // A click into the other pane counts at once.
    await userEvent.click(pane(screen.container, other));
    await typesInto(env, screen.container, other);
    expect(env.fake.opens.map((open) => open.agentId)).toEqual(["a", "b"]);
  },
);

it.each([
  { dragged: "b", target: "a", side: "left", x: 0.05, y: 0.5, order: ["b", "a"] },
  { dragged: "b", target: "a", side: "top", x: 0.5, y: 0.05, order: ["b", "a"] },
  { dragged: "b", target: "a", side: "bottom", x: 0.5, y: 0.95, order: ["a", "b"] },
  { dragged: "b", target: "a", side: "right", x: 0.95, y: 0.5, order: ["a", "b"] },
  // The pane without the keyboard.
  { dragged: "a", target: "b", side: "right", x: 0.95, y: 0.5, order: ["b", "a"] },
])(
  "finding T108: the row of $dragged on the $side edge of $target moves the keyboard with it",
  async ({ dragged, target, side, x, y, order }) => {
    using env = stageFixture();
    await using screen = await renderStage();
    await openTwo(env, screen.container);
    using _row = elsewhere("<button>A row of the list</button>");
    expect((await dropAgent(screen.container, dragged, target, x, y)).side).toBe(side);
    expect(leaves(useMux.getState().layout)).toEqual(order);
    await typesInto(env, screen.container, dragged);
    await userEvent.click(pane(screen.container, target));
    await typesInto(env, screen.container, target);
    expect(env.fake.opens.map((open) => open.agentId)).toEqual(["a", "b"]);
  },
);

it("× on a pane without the keyboard gives it to that pane's sibling, up to the last one", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  await openTwo(env, screen.container);
  await dropAgent(screen.container, "c", "b", 0.5, 0.95);
  await live(env.fake, "c");
  await userEvent.click(pane(screen.container, "a"));
  await typesInto(env, screen.container, "a");
  const close = (name: string) =>
    userEvent.click(
      screen.container.querySelector(`[data-mux-bar] button[aria-label="Close the ${name} pane"]`)!,
    );
  await close("Beta");
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["a", "c"]));
  await typesInto(env, screen.container, "c");
  await close("Alpha");
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["c"]));
  await typesInto(env, screen.container, "c");
  expect(env.fake.opens.map((open) => open.agentId)).toEqual(["a", "b", "c"]);
});

it("resizing by key leaves the keyboard where it is", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  await openTwo(env, screen.container);
  await userEvent.keyboard(KEYS.nudgeRight);
  await vi.waitFor(() => expect(useMux.getState().layout).toMatchObject({ ratio: 0.55 }));
  await typesInto(env, screen.container, "b");
  await userEvent.keyboard(KEYS.equalize);
  await vi.waitFor(() => expect(useMux.getState().layout).toMatchObject({ ratio: 0.5 }));
  await typesInto(env, screen.container, "b");
});

it.each([
  { what: "a text field", html: "<input />" },
  { what: "a dialog", html: '<div role="dialog"><button>OK</button></div>' },
])(
  "$what keeps the keyboard when the layout changes, until a terminal is opened",
  async ({ html }) => {
    using env = stageFixture();
    await using screen = await renderStage();
    openAgentTerminal("a", "Alpha");
    await live(env.fake, "a");
    await typesInto(env, screen.container, "a");
    using outside = elsewhere(html);
    const keeps = async (panes: readonly string[]) => {
      await vi.waitFor(() =>
        expect(
          [...screen.container.querySelectorAll("[data-mux-pane] textarea")].map(
            (one) => one.closest<HTMLElement>("[data-mux-pane]")!.dataset.muxPane,
          ),
        ).toEqual(panes),
      );
      await userEvent.keyboard("y");
      expect(document.activeElement).toBe(outside.holder);
      expect(env.fake.sockets.flatMap((socket) => socket.typed).join("")).toBe("x");
    };
    splitPane("b", "a", "right"); // an observer that took a while to start
    await live(env.fake, "b");
    await keeps(["a", "b"]);
    swapPanes("b", "a");
    await keeps(["b", "a"]);
    panePoppedOut("b");
    await keeps(["a"]);
    openAgentTerminal("a");
    await typesInto(env, screen.container, "a");
    expect(env.fake.opens.map((open) => open.agentId)).toEqual(["a", "b"]);
  },
);

it("pop out: one pane goes to the terminal app; a split layout goes whole to Ghostty", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  const button = () =>
    [...screen.container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Pop out"),
    )!;
  await vi.waitFor(() => expect(button().textContent).toBe("Pop out to Ghostty"));
  await dropAgent(screen.container, "b", "a", 0.5, 0.9);
  await live(env.fake, "b");
  await vi.waitFor(() => expect(button().textContent).toBe("Pop out layout to Ghostty"));
  await userEvent.click(button());
  await vi.waitFor(() => expect(useMux.getState().open).toBe(false));
  expect(env.calls).toHaveLength(1);
  const sent = env.calls[0]!.body as {
    layout: unknown;
    focus: string;
    cell?: { w: number; h: number };
    size: { w: number; h: number };
  };
  expect(env.calls[0]!.action).toBe("popoutLayout");
  expect(sent.layout).toEqual({ dir: "column", ratio: 0.5, a: { id: "a" }, b: { id: "b" } });
  expect(sent.focus).toBe("b");
  expect(sent.cell!.w).toBeGreaterThan(3);
  expect(sent.cell!.h).toBeGreaterThan(8);
  expect(sent.size.w).toBeGreaterThan(500);
  expect(useMux.getState().layout).toBeNull();
});

it("[parity:B22] Stop and Start again take no second click of a double click that began elsewhere", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  const stop = screen.getByRole("button", { name: "Stop", exact: true });
  await expect.element(stop).toBeEnabled();
  strayClick(stop.element());
  expect(env.fake.stops).toEqual([]);
  await stop.click(LOOKED);
  expect(env.fake.stops).toEqual(["a"]);
  const again = screen.getByRole("button", { name: "Start again" });
  await expect.element(again).toBeVisible();
  strayClick(again.element());
  expect(env.fake.opens).toHaveLength(1);
  await again.click(LOOKED);
  await vi.waitFor(() => expect(env.fake.opens).toHaveLength(2));
});

it("a single pane pops out on its own to a terminal app without splits", async () => {
  using env = stageFixture("terminal");
  await using screen = await renderStage();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  await dropAgent(screen.container, "b", "a", 0.9, 0.5);
  await live(env.fake, "b");
  const button = () =>
    [...screen.container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Pop out"),
    )!;
  await vi.waitFor(() => expect(button().textContent).toBe("Pop out to Terminal"));
  await userEvent.click(button());
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["a"]));
  expect(env.calls).toEqual([{ action: "popout", body: "b" }]);
});

it("+ Terminal opens a plain pane; Observe opens an observer on the right of its agent", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("a", "Alpha");
  await live(env.fake, "a");
  const named = (text: string) =>
    [...screen.container.querySelectorAll("button")].find((b) => b.textContent === text)!;
  await vi.waitFor(() => expect(named("Observe")).toBeTruthy());
  await userEvent.click(named("Observe"));
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["a", "shell:observer"]));
  expect(useMux.getState().layout).toMatchObject({ dir: "row" });
  await live(env.fake, "shell:observer");
  await userEvent.click(named("+ Terminal"));
  await vi.waitFor(() => expect(leaves(useMux.getState().layout)).toEqual(["a", "shell:shell-0"]));
  expect(env.calls.map((call) => call.action)).toEqual(["openObserver", "openPlain"]);
  // Its × ends the shell, as closing a window would.
  const close = pane(screen.container, "shell:shell-0").querySelector<HTMLElement>(
    'button[aria-label^="Close the"]',
  )!;
  await userEvent.click(close);
  await vi.waitFor(() =>
    expect(env.calls.at(-1)).toEqual({ action: "end", body: "shell:shell-0" }),
  );
});

it("finding T122: a cut-off name shows whole on hover, in the header and in a pane's bar", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("d", LONG_NAME);
  await live(env.fake, "d");
  screen.container.style.width = "480px";
  const shows = async (name: HTMLElement) => {
    await vi.waitFor(() => expect(name.scrollWidth).toBeGreaterThan(name.clientWidth));
    await userEvent.hover(name);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toBe(LONG_NAME),
    );
    await commands.resetPointer();
    await vi.waitFor(() =>
      expect(document.querySelector('[data-slot="tooltip-popup"]')).toBeNull(),
    );
  };
  await shows(screen.container.querySelector<HTMLElement>("header h2")!);
  await dropAgent(screen.container, "b", "d", 0.9, 0.5);
  await live(env.fake, "b");
  await shows(pane(screen.container, "d").querySelector<HTMLElement>("[data-mux-bar] span")!);
});

it("[parity:B10] a tight header keeps the name readable, the state's dot and every action", async () => {
  using env = stageFixture();
  await using screen = await renderStage();
  openAgentTerminal("d", LONG_NAME);
  await live(env.fake, "d");
  const header = screen.container.querySelector("header")!;
  const name = header.querySelector("h2")!;
  const state = header.querySelector<HTMLElement>("[role=status]")!;
  const shown = () =>
    [...header.querySelectorAll("button")]
      .filter((button) => button.checkVisibility())
      .map((button) => button.textContent || button.ariaLabel);
  const more = screen.getByRole("button", { name: "More actions" });
  const items = () =>
    [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
  const item = (label: string) =>
    [...document.querySelectorAll('[role="menuitem"]')].find((one) => one.textContent === label)!;
  /** Whole, and nothing lies over it. */
  const inReach = (label: string) => {
    const button = [...header.querySelectorAll("button")].find(
      (one) => (one.ariaLabel ?? one.textContent) === label,
    )!;
    const [box, all] = [button.getBoundingClientRect(), header.getBoundingClientRect()];
    expect(box.left).toBeGreaterThanOrEqual(all.left);
    expect(box.right).toBeLessThanOrEqual(all.right);
    for (const x of [box.left + 2, box.right - 2])
      expect(button.contains(document.elementFromPoint(x, box.top + box.height / 2))).toBe(true);
  };
  await vi.waitFor(() => expect(state.textContent).toBe("Attached"));

  // From the whole window down to what the Browser panel leaves of a small one: 360 px of 1100,
  // and 173 px of 800 beside the list of threads.
  const widths = [1000, 660, 560, 480, 360, 244, 173];
  for (const width of widths) {
    screen.container.style.width = `${width}px`;
    await vi.waitFor(() => {
      expect(header.clientWidth).toBe(width);
      expect(header.scrollWidth).toBe(width);
    });
    // Twelve characters, or more where there is room. In the end the buttons come first.
    expect(name.offsetWidth, `the name at ${width}`).toBeGreaterThan(width > 200 ? 80 : 16);
    // Whole, or only its dot: never a part of the word.
    const text = state.querySelector<HTMLElement>("span:last-child")!;
    expect(text.scrollWidth <= text.clientWidth || text.offsetWidth === 1).toBe(true);
    expect(state.offsetWidth, `the state at ${width}`).toBeGreaterThan(7);
    const inBar = shown();
    for (const label of ["More actions", "Close"]) if (inBar.includes(label)) inReach(label);
    if (inBar.includes("More actions")) {
      await more.click();
      await vi.waitFor(() => expect(items()).not.toEqual([]));
    }
    expect([...inBar, ...items()]).toEqual(
      expect.arrayContaining([
        "+ Terminal",
        "+ Claude",
        "Observe",
        "Pop out to Ghostty",
        "Stop",
        "Close",
      ]),
    );
    if (items().length > 0 && width !== widths.at(-1)) {
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(items()).toEqual([]));
    }
  }
  expect(shown()).toEqual(["More actions", "Close"]);
  // The second click of a double click never ends the process, wherever it lands.
  clickAt(middle(item("Stop")), 2);
  await vi.waitFor(() => expect(items()).toEqual([]));
  await more.click();
  await vi.waitFor(() => expect(items()).toContain("Stop"));
  expect(env.fake.stops).toEqual([]);
  await screen.getByRole("menuitem", { name: "Stop" }).click();
  await vi.waitFor(() => expect(env.fake.stops).toEqual(["d"]));

  await vi.waitFor(() => expect(items()).toEqual([]));

  screen.container.style.width = "360px";
  const bothInReach = () =>
    vi.waitFor(() => {
      expect(header.scrollWidth).toBe(360);
      for (const label of ["More actions", "Close"]) inReach(label);
    });
  await vi.waitFor(() => expect(state.textContent).toContain("Start again"));
  await bothInReach();
  await dropAgent(screen.container, "b", "d", 0.9, 0.5);
  await live(env.fake, "b");
  // At its point: an element given to click() is found again by its text, which can change meanwhile.
  clickAt(middle(pane(screen.container, "d").querySelector("[data-mux-bar] span")!));
  await vi.waitFor(() => expect(name.textContent).toBe(LONG_NAME));
  await bothInReach();
  await more.click();
  await vi.waitFor(() => expect(items()).toContain("Pop out layout to Ghostty"));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(items()).toEqual([]));

  // The bar of a pane that shares this room with another says it with a dot as well.
  const bar = pane(screen.container, "d").querySelector<HTMLElement>("[data-mux-bar]")!;
  await live(env.fake, "d"); // showing it anew started it again
  await env.fake.transport.stop("d");
  await vi.waitFor(() => expect(bar.textContent).toBe(LONG_NAME + "Process exited (code 0)"));
  await vi.waitFor(() => expect(bar.scrollWidth).toBe(bar.clientWidth));
  expect(bar.querySelector<HTMLElement>("span")!.offsetWidth).toBeGreaterThan(70);
  // In a tiny one the name gives way too, and it can still be closed.
  screen.container.style.width = "160px";
  await vi.waitFor(() => expect(bar.clientWidth).toBeLessThan(90));
  await vi.waitFor(() => expect(bar.scrollWidth).toBe(bar.clientWidth));
});
