import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { openCommandPalette } from "../../commandPaletteBus";
import { useCommandPaletteStore } from "../../commandPaletteStore";
import { CommandPalette } from "../../components/CommandPalette";
import { SidebarProvider } from "../../components/ui/sidebar";
import { useLaunch } from "../launch/actions";
import { GatewayHost } from "../gateway/GatewayHost";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { usePanelStore } from "../panel/panelStore";
import HelperMenu from "../registry/topbar/Helper";
import { AgentvilleLayout } from "../shell/AgentvilleLayout";
import { snapshotFixture } from "./snapshot.fixture";
import { openSurface } from "./surfaces";
// The palette and popovers are only clickable above their backdrops with the app styles.
import "../../index.css";

// No passthrough: every engine request reaches this in-memory fixture.
function engine() {
  const snapshot = snapshotFixture();
  return vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    const path = String(url).split("/api/agentville/")[1] ?? "";
    if (path === "agents") return Response.json(snapshot);
    if (path === "gateway/status")
      return Response.json({
        live: true,
        unread: 0,
        autoMinutes: 5,
        autoSendSeconds: 15,
      });
    if (path === "gateway/routes") return Response.json({ routes: [] });
    if (path === "gateway/outbox") return Response.json({ items: [] });
    if (path === "artifacts") return Response.json({ artifacts: [] });
    if (path === "accounts")
      return Response.json({
        active: "pool",
        accounts: [],
        pool: { available: true },
        login: { present: true, id: null },
        adding: false,
        network: null,
        autoSwitch: null,
      });
    return Response.json({ error: "Not in this fixture" }, { status: 404 });
  });
}

async function village() {
  // Stores outlive a test's page.
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  useLaunch.setState({ request: null });
  return render(
    <SidebarProvider>
      <CommandPalette>
        <AgentvilleLayout panel={<AgentvillePanel onOpenThread={() => {}} />}>
          <div />
        </AgentvilleLayout>
        <GatewayHost />
      </CommandPalette>
    </SidebarProvider>,
  );
}

// An option's name ends with its shortcut, when it has one.
async function run(title: string) {
  openCommandPalette({ query: title });
  await page
    .getByRole("option", { name: new RegExp(`^${title}`) })
    .first()
    .click();
}

const dialog = (name: string | RegExp) => page.getByRole("dialog", { name });

describe("Agentville command palette commands", () => {
  it.each([
    ["New agent", () => dialog(/agent/i)],
    ["Message agents", () => dialog(/Message agents/)],
    ["Fleet actions", () => dialog("Fleet actions")],
    ["Gateway messages", () => page.getByRole("region", { name: "Gateway" })],
    ["Artifacts", () => dialog("Artifacts")],
    ["Browser", () => page.getByRole("complementary", { name: "Browser" })],
    // The palette is a dialog too, and it is still closing.
    ["Accounts", () => page.getByRole("heading", { name: "Accounts", exact: true })],
  ])("opens %s", async (title, surface) => {
    using _engine = engine();
    await using _screen = await village();
    await expect.element(page.getByRole("button", { name: "Message agents…" })).toBeVisible();
    await run(title);
    await expect.element(surface().first()).toBeVisible();
  });

  it.each([
    ["Agent tree", "Tree"],
    ["Models", "Models"],
  ])("shows the %s view", async (title, button) => {
    using _engine = engine();
    usePanelStore.getState().setPanelMode("collapsed");
    await using _screen = await village();
    await run(title);
    await expect
      .element(page.getByRole("button", { name: button, exact: true }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("goes to the village and to the settings page", async () => {
    using _engine = engine();
    await using screen = await village();
    await run("Agentville settings");
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe("/settings/agentville"),
    );
    await run("Open village");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/village"));
  });

  it("keeps a surface that is already open", async () => {
    using _engine = engine();
    await using _screen = await village();
    await run("Browser");
    await expect.element(page.getByRole("complementary", { name: "Browser" })).toBeVisible();
    await run("Browser");
    await expect.element(page.getByRole("complementary", { name: "Browser" })).toBeVisible();
  });

  it("says so when the surface is not there", async () => {
    await expect(openSurface("[data-nothing]", 50, 50)).rejects.toThrow(/isn't available/);
  });
});

describe("Helper popover", () => {
  it.each(["escape", "outside"])("closes on %s and returns focus to its button", async (how) => {
    using _request = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () =>
        Response.json({ enabled: false, callsToday: 0, lastError: null, lastOkAt: null }),
      );
    await using screen = await render(
      <>
        <HelperMenu />
        <p style={{ marginTop: 300 }}>Elsewhere</p>
      </>,
    );
    const button = screen.getByRole("button", { name: "Helper" });
    await button.click();
    const toggle = page.getByRole("checkbox", { name: "Helper (Haiku)" });
    await expect.element(toggle).toBeVisible();
    if (how === "escape") await userEvent.keyboard("{Escape}");
    else await screen.getByText("Elsewhere").click();
    await expect.element(toggle).not.toBeInTheDocument();
    if (how === "escape") await expect.element(button).toHaveFocus();
  });
});
