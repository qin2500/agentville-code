/** The list and agent menu beside the built-in terminal, ports of Agentville's `e2e/term.spec.mjs`. */
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AgentMenu } from "../menu/AgentMenu";
import { leaves } from "../mux/model";
import { MuxStage } from "../mux/MuxStage";
import { openAgentTerminal, resetMux, useMux } from "../mux/store";
import { configureTerminals, resetTerminals } from "../terminal/registry";
import { createFakeEngine } from "../terminal/testing/fakeEngine";
import { villageStore } from "../village/store";
import { AgentvillePanel } from "./AgentvillePanel";
import {
  createMockAgentsStore,
  FIXTURE_NOW,
  makeAgent,
  makeSnapshot,
  resetPanelState,
} from "./fixtures";
import { AgentsStoreContext } from "./panelStore";
import "../../index.css";

const agents = [
  makeAgent({ id: "a", name: "Alpha" }),
  makeAgent({ id: "b", name: "Beta" }),
  makeAgent({ id: "s", name: "Sidekick", kind: "subagent", role: "solo" }),
  makeAgent({ id: "l", name: "Elsewhere", kind: "session" }),
  makeAgent({
    id: "t",
    name: "Thread",
    owner: "t3",
    t3: { environmentId: "env", threadId: "thread-1" },
  }),
];

async function renderAll() {
  await page.viewport(1200, 700);
  resetPanelState("docked");
  const fake = createFakeEngine();
  configureTerminals({ transport: fake.transport });
  const snapshot = makeSnapshot(agents, { term: { available: true, running: [], plain: [] } });
  const store = createMockAgentsStore({ snapshot, error: null, updatedAt: FIXTURE_NOW });
  const spy = vi.spyOn(villageStore, "getState").mockReturnValue(store.getState());
  const screen = await render(
    <AgentsStoreContext value={store}>
      <div className="flex h-screen w-screen">
        <AgentvillePanel />
        <MuxStage />
        <AgentMenu />
      </div>
    </AgentsStoreContext>,
    { router: false },
  );
  const row = (id: string) =>
    screen.container.querySelector<HTMLElement>(`[data-av-row][data-id="${id}"]`)!;
  await vi.waitFor(() => expect(row("a")).toBeTruthy());
  return {
    container: screen.container,
    row,
    async [Symbol.asyncDispose]() {
      await screen.unmount();
      spy.mockRestore();
      resetMux();
      resetTerminals();
      history.replaceState(null, "", location.pathname + location.search);
    },
  };
}

const menu = () => document.querySelector<HTMLDialogElement>("dialog[data-av-menu]");
const items = () => [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
const term = () => menu()?.querySelector<HTMLElement>('[data-cm="term"]');

it("[parity:B12] drags an agent's row onto a terminal pane to split it", async () => {
  await using screen = await renderAll();
  // Rows drag only while the terminal is open.
  expect(screen.row("b").draggable).toBe(false);
  openAgentTerminal("a", "Alpha");
  await vi.waitFor(() => expect(screen.row("b").draggable).toBe(true));
  const pane = () => screen.container.querySelector<HTMLElement>('[data-mux-pane="a"]')!;
  await vi.waitFor(() => expect(pane()).toBeTruthy());
  await userEvent.dragAndDrop(screen.row("b"), pane());
  await vi.waitFor(() =>
    expect(leaves(useMux.getState().layout)).toEqual(expect.arrayContaining(["a", "b"])),
  );
});

it("[parity:B12] lets every row drag, and the pane refuses one that can't open with the reason", async () => {
  await using screen = await renderAll();
  openAgentTerminal("a", "Alpha");
  const pane = () => screen.container.querySelector<HTMLElement>('[data-mux-pane="a"]')!;
  await vi.waitFor(() => expect(pane()).toBeTruthy());
  /** The drag's own events, held over the pane: what a real drag shows before the button is let go. */
  const hold = (id: string) => {
    const dataTransfer = new DataTransfer();
    const box = pane().getBoundingClientRect();
    const at = {
      dataTransfer,
      bubbles: true,
      cancelable: true,
      clientX: box.right - 20,
      clientY: box.top + box.height / 2,
    };
    screen.row(id).dispatchEvent(new DragEvent("dragstart", at));
    pane().dispatchEvent(new DragEvent("dragover", at));
    return () => pane().dispatchEvent(new DragEvent("drop", at));
  };
  const zone = () => screen.container.querySelector<HTMLElement>("[data-mux-drop]");
  for (const [id, why] of [
    ["s", "Open its lead instead"],
    ["l", "Already running in another terminal"],
    ["t", "Open its thread instead"],
  ] as const) {
    expect(screen.row(id).draggable).toBe(true);
    const drop = hold(id);
    await vi.waitFor(() => expect(zone()?.textContent).toBe(why));
    expect(zone()!.hasAttribute("data-mux-refused")).toBe(true);
    drop();
    await vi.waitFor(() => expect(zone()).toBeNull());
    expect(leaves(useMux.getState().layout)).toEqual(["a"]);
  }
  // A real drag of the same row changes nothing either.
  await userEvent.dragAndDrop(screen.row("s"), pane());
  expect(leaves(useMux.getState().layout)).toEqual(["a"]);
  // One that can open says where it would go; the pane's own agent has nowhere to go.
  hold("b");
  await vi.waitFor(() => expect(zone()?.textContent).toBe("Split right"));
  expect(zone()!.hasAttribute("data-mux-refused")).toBe(false);
  hold("a");
  await vi.waitFor(() => expect(zone()).toBeNull());
});

it("[parity:D5] opens from the terminal's name, and gives a terminal already there the keyboard", async () => {
  await using screen = await renderAll();
  openAgentTerminal("a", "Alpha");
  const pane = () =>
    screen.container.querySelector<HTMLElement>('[data-agentville-terminal-pane="a"]');
  await vi.waitFor(() => expect(pane()?.contains(document.activeElement)).toBe(true), {
    timeout: 5000,
  });
  const title = screen.container.querySelector<HTMLElement>('h2[data-agent-id="a"]')!;
  await userEvent.click(title, { button: "right" });
  // The first menu of the page loads its actions first, which takes a while on a busy machine.
  await vi.waitFor(() => expect(term()?.textContent).toBe("In the terminal"), { timeout: 5000 });
  await vi.waitFor(() => expect(menu()!.contains(document.activeElement)).toBe(true));
  term()!.click();
  await vi.waitFor(() => expect(menu()).toBeNull());
  await vi.waitFor(() => expect(pane()!.contains(document.activeElement)).toBe(true));
});

it("[parity:D5] lists Open in terminal first, and opens it from the keyboard", async () => {
  await using screen = await renderAll();
  screen.row("b").focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await vi.waitFor(() => expect(term()).toBeTruthy());
  expect(items()[0]).toBe(term());
  expect(term()!.textContent).toBe("Open in terminal");
  await vi.waitFor(() => expect(document.activeElement).toBe(term()));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(useMux.getState().focus).toBe("b"));
});

it("[parity:D5] says why a subagent or a live session can't open", async () => {
  await using screen = await renderAll();
  for (const [id, why] of [
    ["s", "Open its lead instead"],
    ["l", "Already running in another terminal"],
  ] as const) {
    await userEvent.dblClick(screen.row(id));
    await vi.waitFor(() => expect(term()?.textContent).toContain(why));
    expect(term()!.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).not.toBe(term());
    term()!.click();
    expect(useMux.getState().open).toBe(false);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(menu()).toBeNull());
  }
});

it("[parity:B12] switches the open terminal on a single click, but not to one that can't open", async () => {
  await using screen = await renderAll();
  await userEvent.click(screen.row("a"));
  expect(useMux.getState().open).toBe(false);
  openAgentTerminal("a", "Alpha");
  await userEvent.click(screen.row("b"));
  await vi.waitFor(() => expect(useMux.getState().focus).toBe("b"));
  await userEvent.click(screen.row("s"));
  expect(useMux.getState().focus).toBe("b");
});

it("[parity:D5] gives focus back to the row when Escape closes a keyboard-opened menu", async () => {
  await using screen = await renderAll();
  for (const key of ["{Shift>}{F10}{/Shift}", "{ContextMenu}"]) {
    screen.row("b").focus();
    await userEvent.keyboard(key);
    await vi.waitFor(() => expect(menu()?.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(menu()).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.row("b")));
  }
});
