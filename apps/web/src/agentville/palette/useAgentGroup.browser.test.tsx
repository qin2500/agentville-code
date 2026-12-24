import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { openCommandPalette } from "../../commandPaletteBus";
import { useCommandPaletteStore } from "../../commandPaletteStore";
import { CommandPalette } from "../../components/CommandPalette";
import { SidebarProvider } from "../../components/ui/sidebar";
import { openAgentTerminal, resetMux, useMux } from "../mux/store";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { makeAgent, makeSnapshot } from "../panel/fixtures";
import { usePanelStore } from "../panel/panelStore";
import { useAgentGroup } from "./useAgentGroup";
import "../../index.css";

const LEAD = "claude-code:lead";
const agents = [
  makeAgent({ id: LEAD, name: "Quarry Lead", project: "stonework", bucket: "stalled" }),
  makeAgent({
    id: "claude-code:db",
    name: "Quarry Database",
    project: "stonework",
    bucket: "stalled",
    severity: "error",
  }),
  makeAgent({ id: "codex:solo", name: "Baker", project: "bakery" }),
];

const engine = (list = agents) =>
  vi
    .spyOn(window, "fetch")
    .mockImplementation(async (url) =>
      String(url).endsWith("/agents")
        ? Response.json(makeSnapshot(list, { term: { available: true, running: [], plain: [] } }))
        : Response.json({ error: "Not in this fixture" }, { status: 404 }),
    );

async function open(router = "/settings/general") {
  // Stores outlive a test's page.
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  usePanelStore.getState().selectAgent(null);
  usePanelStore.getState().setPanelMode("docked");
  usePanelStore.getState().setView("tree");
  return render(
    <SidebarProvider>
      <CommandPalette>
        <AgentvillePanel onOpenThread={() => {}} />
      </CommandPalette>
    </SidebarProvider>,
    { router },
  );
}

const option = (name: string) => page.getByRole("option", { name: new RegExp(name) });

describe("Agentville agents in the command palette", () => {
  it.each(["/settings/general", "/village"])(
    "[parity:D13] lists matching agents and selects one with Enter from %s",
    async (from) => {
      using _engine = engine();
      await using screen = await open(from);
      openCommandPalette({ query: "quarry" });
      await expect.element(option("Quarry Lead")).toMatchTextContent("stonework · Needs you");
      await expect.element(option("Quarry Database")).toMatchTextContent("stonework · Error");
      await expect.element(option("Baker")).not.toBeInTheDocument();

      await userEvent.fill(page.getByRole("combobox"), "quarry lead");
      await expect.element(option("Quarry Database")).not.toBeInTheDocument();
      await userEvent.keyboard("{Enter}");

      await expect
        .element(screen.getByRole("treeitem", { name: /Quarry Lead/ }))
        .toHaveAttribute("aria-selected", "true");
      const { location } = screen.router!.state;
      expect(location.pathname).toBe("/village");
      expect(decodeURIComponent(location.hash)).toContain(`agent=${LEAD}`);
      await expect.element(page.getByRole("combobox")).not.toBeInTheDocument();
    },
  );

  it("shows the agent in the terminal view too when that is open", async () => {
    using _engine = engine();
    await using screen = await open("/village");
    await expect.element(screen.getByRole("treeitem", { name: /Baker/ })).toBeVisible();
    openAgentTerminal("codex:solo", "Baker");
    openCommandPalette({ query: "quarry lead" });
    await expect.element(option("Quarry Lead")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(useMux.getState().focus).toBe(LEAD));
    resetMux();
  });

  it("shows the best eight of 1,000 agents", async () => {
    using _engine = engine(
      Array.from({ length: 1000 }, (_, i) =>
        makeAgent({ id: `claude-code:${i}`, name: `Quarry ${i}` }),
      ),
    );
    await using _screen = await open();
    openCommandPalette({ query: "quarry" });
    await expect.element(option("Quarry").first()).toBeVisible();
    expect(option("Quarry").elements()).toHaveLength(8);
  });

  it("leaves the commands-only search to T3", async () => {
    using _engine = engine();
    await using _screen = await open();
    openCommandPalette({ query: "quarry" });
    await expect.element(option("Quarry Lead")).toBeVisible();
    await userEvent.fill(page.getByRole("combobox"), ">quarry");
    await expect.element(option("Quarry Lead")).not.toBeInTheDocument();
  });

  it("asks the engine for nothing and lists nothing without a village", async () => {
    using request = engine();
    function Probe({ available }: { available: boolean }) {
      return <output>{useAgentGroup("quarry", available).length} groups</output>;
    }
    await using screen = await render(<Probe available={false} />);
    await expect.element(screen.getByText("0 groups")).toBeVisible();
    // T3 may still be looking for its own environment.
    expect(request.mock.calls.filter(([url]) => String(url).includes("/agentville/"))).toEqual([]);
    await screen.rerender(<Probe available />);
    await expect.element(screen.getByText("1 groups")).toBeVisible();
  });
});
