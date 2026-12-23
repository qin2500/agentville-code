/** Ports legacy `main.js` keyboard handling, `app.activate` and the row layout of `.row`. */
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { AgentMenu } from "../menu/AgentMenu";
import { closeAgentTerminal, useMux } from "../mux/store";
import { villageStore } from "../village/store";
import { AgentvillePanel } from "./AgentvillePanel";
import {
  createMockAgentsStore,
  FIXTURE_NOW,
  makeAgent,
  makeSnapshot,
  resetPanelState,
} from "./fixtures";
import { AgentsStoreContext, usePanelStore } from "./panelStore";
import "../../index.css";

const agents = [
  makeAgent({ id: "job", name: "Background Job", bucket: "stalled" }),
  makeAgent({ id: "asks", name: "Second Stalled", bucket: "stalled" }),
  makeAgent({ id: "helper", name: "Helper", kind: "subagent", role: "sub" }),
  makeAgent({
    id: "owned",
    name: "Thread Agent",
    owner: "t3",
    t3: { environmentId: "env", threadId: "thread-1" },
  }),
  makeAgent({
    id: "long",
    name: "A very long agent name that has to give way to its age and changes",
    changes: { added: 8_532_179, removed: 8_532_179, files: 38_682 },
  }),
];

/** The shared activate and menu read the village store, so it answers with the fixture too. */
async function renderPanel(onThread?: (threadId: string) => void) {
  const snapshot = makeSnapshot(agents, { term: { available: true, running: [], plain: [] } });
  const store = createMockAgentsStore({ snapshot, error: null, updatedAt: FIXTURE_NOW });
  const spy = vi.spyOn(villageStore, "getState").mockReturnValue(store.getState());
  const screen = await render(
    <AgentsStoreContext value={store}>
      <div className="flex h-screen">
        <AgentvillePanel onOpenThread={({ threadId }) => onThread?.(threadId)} />
        <AgentMenu />
      </div>
    </AgentsStoreContext>,
    { router: false }, // Keys and double-click need no router.
  );
  return {
    container: screen.container,
    async [Symbol.asyncDispose]() {
      await screen.unmount();
      spy.mockRestore();
      closeAgentTerminal();
    },
  };
}

const row = (container: Element, id: string) =>
  container.querySelector<HTMLButtonElement>(`[data-av-row][data-id="${id}"]`)!;

describe("panel keys and double-click [parity:D4]", () => {
  it("handles /, backslash, F, V, J, K and Esc, and leaves typing alone", async () => {
    resetPanelState("docked");
    await using screen = await renderPanel();
    const state = () => usePanelStore.getState();
    const search = () => screen.container.querySelector<HTMLInputElement>("#q")!;

    await userEvent.keyboard("f");
    expect(state().panelMode).toBe("full");
    await userEvent.keyboard("f");
    expect(state().panelMode).toBe("docked");

    await userEvent.keyboard("\\");
    expect(state().panelMode).toBe("collapsed");
    await userEvent.keyboard("/");
    expect(state().panelMode).toBe("docked");
    expect(document.activeElement).toBe(search());

    await userEvent.keyboard("fvj");
    expect(state().query).toBe("fvj");
    expect(state().panelMode).toBe("docked");
    await userEvent.keyboard("{Escape}{Escape}");
    expect(state().query).toBe("");
    expect(document.activeElement).not.toBe(search());

    await userEvent.keyboard("v");
    expect(state().views.docked).toBe("tree");
    await userEvent.keyboard("vv");
    expect(state().views.docked).toBe("team");

    await userEvent.keyboard("j");
    const first = state().selectedId;
    expect(["job", "asks"]).toContain(first);
    expect(document.activeElement).toBe(row(screen.container, first!));
    await userEvent.keyboard("j");
    expect(state().selectedId).not.toBe(first);
    await userEvent.keyboard("k");
    expect(state().selectedId).toBe(first);
    await userEvent.keyboard("{Escape}");
    expect(state().selectedId).toBeNull();
  });

  it("opens a non-T3 agent in the terminal, a T3 agent in its thread, else the menu", async () => {
    resetPanelState("full");
    const threads: string[] = [];
    await using screen = await renderPanel((id) => threads.push(id));
    const onScreen = () => (useMux.getState().open ? useMux.getState().focus : null);

    await userEvent.dblClick(row(screen.container, "job"));
    expect(onScreen()).toBe("job");
    expect(usePanelStore.getState().selectedId).toBe("job");
    closeAgentTerminal();

    await userEvent.dblClick(row(screen.container, "owned"));
    expect(threads).toEqual(["thread-1"]);
    expect(onScreen()).toBeNull();

    await userEvent.dblClick(row(screen.container, "helper"));
    expect(onScreen()).toBeNull();
    await expect.element(page.getByRole("dialog", { name: "Helper" })).toBeVisible();
  });

  it("reaches the Tree and Models views from the tabs and V [parity:D2] [parity:D3]", async () => {
    resetPanelState("docked");
    await using screen = await renderPanel();
    await userEvent.keyboard("v");
    await expect.element(page.getByRole("tree")).toBeVisible();
    await userEvent.keyboard("v");
    expect(usePanelStore.getState().views.docked).toBe("models");
    expect(screen.container.textContent).not.toContain("Switch back to Team view");
    expect(screen.container.textContent).not.toMatch(/\bTasks\b/);
  });

  it("keeps a long name, the changes chip and the age apart", async () => {
    await page.viewport(1440, 900);
    resetPanelState("full");
    await using screen = await renderPanel();
    const long = row(screen.container, "long");
    const chip = long.querySelector('[data-av-chip="changes"]')!.getBoundingClientRect();
    const age = long.querySelector("[data-av-live]")!.getBoundingClientRect();
    const name = long.querySelector('[dir="auto"]')!.getBoundingClientRect();
    expect(name.width).toBeGreaterThanOrEqual(40);
    expect(name.right).toBeLessThanOrEqual(chip.left);
    expect(chip.right).toBeLessThanOrEqual(age.left);
  });
});
