/** Ports legacy `main.js` keyboard handling, `app.activate` and the row layout of `.row`. */
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { closeAgentTerminal, useTerminalStage } from "../terminal/store";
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
  makeAgent({ id: "owned", name: "Thread Agent", owner: "t3" }),
  makeAgent({
    id: "long",
    name: "A very long agent name that has to give way to its age and changes",
    changes: { added: 8_532_179, removed: 8_532_179, files: 38_682 },
  }),
];

async function renderPanel(onThread?: (id: string) => void) {
  const snapshot = makeSnapshot(agents, { term: { available: true, running: [], plain: [] } });
  const store = createMockAgentsStore({ snapshot, error: null, updatedAt: FIXTURE_NOW });
  return render(
    <AgentsStoreContext value={store}>
      <div className="flex h-screen">
        <AgentvillePanel onActivateAgent={(agent) => onThread?.(agent.id)} />
      </div>
    </AgentsStoreContext>,
    { router: false }, // Keys and double-click need no router.
  );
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

  it("opens a non-T3 agent in the terminal, a T3 agent in its thread, and explains a refusal", async () => {
    resetPanelState("full");
    const threads: string[] = [];
    using _terminal = { [Symbol.dispose]: closeAgentTerminal };
    await using screen = await renderPanel((id) => threads.push(id));

    await userEvent.dblClick(row(screen.container, "job"));
    expect(useTerminalStage.getState().agentId).toBe("job");
    expect(usePanelStore.getState().selectedId).toBe("job");
    closeAgentTerminal();

    await userEvent.dblClick(row(screen.container, "owned"));
    expect(threads).toEqual(["owned"]);
    expect(useTerminalStage.getState().agentId).toBeNull();

    await userEvent.dblClick(row(screen.container, "helper"));
    expect(useTerminalStage.getState().agentId).toBeNull();
    expect(screen.container.querySelector("#toast")?.textContent).toContain(
      "Open its lead instead",
    );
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
