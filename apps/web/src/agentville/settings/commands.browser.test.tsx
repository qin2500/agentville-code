import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { openCommandPalette } from "../../commandPaletteBus";
import { useCommandPaletteStore } from "../../commandPaletteStore";
import { CommandPalette } from "../../components/CommandPalette";
import { SidebarProvider } from "../../components/ui/sidebar";
import { installCommandPaletteCommands } from "../../shortcuts/commandPaletteCommands";
import { DockSheet } from "../dock/DockSheet";
import { useLaunch } from "../launch/actions";
import { AgentMenu } from "../menu/AgentMenu";
import { openAgentMenu, openAgentSheet } from "../menu/events";
import { GatewayHost } from "../gateway/GatewayHost";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { usePanelStore } from "../panel/panelStore";
import { agentActions } from "../registry";
import HelperMenu from "../registry/topbar/Helper";
import { AgentvilleLayout } from "../shell/AgentvilleLayout";
import { snapshotFixture } from "./snapshot.fixture";
import { openSurface } from "./surfaces";
import { villageStore } from "../village/store";
// The palette and popovers are only clickable above their backdrops with the app styles.
import "../../index.css";

const artifact = {
  id: "11111111-2222-4333-8444-555555555555",
  title: "Harbour plan",
  project: "/work/harbour",
  url: "",
  updatedAt: 1,
  versions: 1,
  viewable: true,
  viewUrl: "/artifact-view/11111111-2222-4333-8444-555555555555/index.html",
};

// No passthrough: every engine request reaches this in-memory fixture.
function engine(snapshot: { agents: object[] } = snapshotFixture()) {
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
    if (path === "artifacts") return Response.json({ artifacts: [artifact] });
    if (String(url).endsWith(artifact.viewUrl)) return new Response("<p>Saved copy</p>");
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
          <Dock />
          <AgentMenu />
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

const LEAD = snapshotFixture().agents[0]!.id;
const PALETTE_KEYS = "{Control>}k{/Control}";
function shortcuts(router: Parameters<typeof installCommandPaletteCommands>[0]) {
  const stack = new DisposableStack();
  stack.use(vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64"));
  stack.defer(
    installCommandPaletteCommands(router, { keybindings: () => DEFAULT_RESOLVED_KEYBINDINGS }),
  );
  return stack;
}
async function openOver(name: string) {
  if (name === "the dock") await page.getByRole("button", { name: "The dock" }).click();
  else openAgentMenu(LEAD, { x: 200, y: 200 });
  await vi.waitFor(() => expect(document.querySelector("dialog:modal")).toBeTruthy());
}
/** The village draws the dock over itself. */
function Dock() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>The dock</button>
      {open && <DockSheet close={() => setOpen(false)} href={null} select={() => {}} />}
    </>
  );
}

const palette = () => page.getByTestId("command-palette");
/** The dialog or popover that has the keyboard. */
const focusedSurface = () =>
  document.activeElement?.closest('[role="dialog"]:not([data-command-palette])');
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

  // The palette gives the keyboard back when its closing animation ends. It has one only once it
  // has opened all the way, as it has by the time a person has typed.
  it.each(
    ["New agent", "Message agents", "Fleet actions", "Accounts"].flatMap((title) => [
      [title, "the agent search"],
      [title, "nothing"],
    ]),
  )("gives the keyboard to %s when it was in %s", async (title, from) => {
    using _engine = engine();
    // Room for the list and its search beside a browser panel left open.
    await page.viewport(1400, 900);
    usePanelStore.getState().setPanelMode("docked");
    usePanelStore.getState().setView("tree");
    await using _screen = await village();
    const search = page.getByRole("searchbox", { name: "Search agents" });
    await expect.element(search).toBeVisible();
    const field = search.element() as HTMLInputElement;
    field[from === "nothing" ? "blur" : "focus"]();
    openCommandPalette({ query: title });
    await expect
      .element(page.getByRole("option", { name: new RegExp(`^${title}`) }).first())
      .toBeVisible();
    await vi.waitFor(() => expect(getComputedStyle(palette().element()).opacity).toBe("1"));
    await userEvent.keyboard("{Enter}");
    await expect.element(palette()).not.toBeInTheDocument();
    await vi.waitFor(() => expect(focusedSurface()).toBeTruthy());
    await userEvent.keyboard("hello");
    expect(focusedSurface()).toBeTruthy();
    expect(field.value).toBe("");
  });

  it("opens over Artifacts, goes back to it, and leaves it for a command", async () => {
    using _engine = engine();
    await using _screen = await village();
    await run("Artifacts");
    const artifacts = dialog("Artifacts");
    await expect.element(artifacts).toBeVisible();
    await expect.element(palette()).not.toBeInTheDocument();
    await artifacts.getByRole("button", { name: /Harbour plan/ }).click();
    const back = artifacts.getByRole("button", { name: "← Artifacts" });
    await expect.element(back).toHaveFocus();

    openCommandPalette();
    await userEvent.keyboard("new agent");
    await expect.element(page.getByRole("combobox")).toHaveValue("new agent");
    await userEvent.keyboard("{Escape}");
    await expect.element(palette()).not.toBeInTheDocument();
    await expect.element(back).toHaveFocus();

    // A real click, so anything over the palette would take it.
    await run("New agent");
    await expect.element(artifacts).not.toBeInTheDocument();
    await expect.element(palette()).not.toBeInTheDocument();
    await vi.waitFor(() => expect(focusedSurface()).toBeTruthy());
  });

  // Both are native modal windows, as Artifacts is: what is outside them takes no keys.
  it.each(["the dock", "an agent's menu"])("opens over %s and goes back to it", async (name) => {
    using _engine = engine();
    await page.viewport(1400, 900);
    await using screen = await village();
    using _shortcuts = shortcuts(screen.router!);
    const under = () => document.querySelector("dialog:modal");
    await openOver(name);

    await userEvent.keyboard(PALETTE_KEYS);
    await expect.element(page.getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("fleet");
    await expect.element(page.getByRole("combobox")).toHaveValue("fleet");
    await userEvent.keyboard("{Escape}");
    await expect.element(palette()).not.toBeInTheDocument();
    expect(under()?.contains(document.activeElement)).toBe(true);

    await userEvent.keyboard(PALETTE_KEYS);
    await userEvent.keyboard("fleet actions");
    await expect
      .element(page.getByRole("option", { name: /^Fleet actions/ }).first())
      .toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(dialog("Fleet actions")).toBeVisible();
    await expect.element(palette()).not.toBeInTheDocument();
    expect(under()).toBeNull();
    await vi.waitFor(() => expect(focusedSurface()).toBeTruthy());
    // On top: a click in its middle is a click on it.
    const { x, y, width, height } = focusedSurface()!.getBoundingClientRect();
    expect(
      focusedSurface()!.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
    ).toBe(true);
  });

  it("keeps the keyboard when the menu under it fills in late", async () => {
    using _engine = engine();
    await page.viewport(1400, 900);
    await using screen = await village();
    using _shortcuts = shortcuts(screen.router!);
    const late = "./agentActions/act-late.ts";
    const loaded = Promise.withResolvers<void>();
    Object.assign(agentActions, {
      [late]: () => loaded.promise.then(() => ({ default: [] })),
    });
    using _late = { [Symbol.dispose]: () => Reflect.deleteProperty(agentActions, late) };
    await openOver("an agent's menu");
    const search = page.getByRole("combobox");
    const entries = () => document.querySelectorAll("dialog:modal [role=menuitem]").length;

    await userEvent.keyboard(PALETTE_KEYS);
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard("fl");
    expect(entries()).toBe(0);
    loaded.resolve();
    await vi.waitFor(() => expect(entries()).toBeGreaterThan(0));
    await userEvent.keyboard("eet");
    await expect.element(search).toHaveValue("fleet");
  });

  it.each([
    ["Edit", "New agent"],
    ["Message agents", "Fleet actions"],
  ])("keeps what was typed in %s when a command takes its place", async (name, command) => {
    using _engine = engine();
    await page.viewport(1400, 900);
    await using _screen = await village();
    const field = () =>
      name === "Edit"
        ? page.getByRole("textbox", { name: "Name" })
        : page.getByRole("textbox", { name: "Message" });
    const openIt = () => (name === "Edit" ? openAgentSheet(LEAD, true) : run(name));
    await openIt();
    await field().fill("Half a sentence");
    // Who gets a message is as much a choice as its text.
    const left = page.getByRole("checkbox", { name: /Solo|Lead/ }).first();
    if (name !== "Edit") await left.click();
    await run(command);
    await expect.element(dialog(command)).toBeVisible();
    await expect.element(field()).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog(command)).not.toBeInTheDocument();

    await openIt();
    await expect.element(field()).toHaveValue("Half a sentence");
    if (name !== "Edit") await expect.element(left).not.toBeChecked();
    // Closed by hand, it is let go.
    await field().click();
    await userEvent.keyboard("{Escape}");
    await expect.element(field()).not.toBeInTheDocument();
    await openIt();
    await expect.element(field()).toHaveValue("");
  });

  it("keeps a message for one agent out of the message to many", async () => {
    using _engine = engine();
    await page.viewport(1400, 900);
    await using _screen = await village();
    const text = page.getByRole("textbox", { name: "Message" });
    const toOne = async () => {
      await run("Fleet actions");
      await page.getByRole("button", { name: "Message one agent" }).click();
      await expect.element(dialog("Message one agent")).toBeVisible();
    };
    await toOne();
    await page.getByRole("radio").first().click();
    await text.fill("For your eyes only");
    await run("Fleet actions");
    await dialog("Fleet actions").getByRole("button", { name: "Message agents" }).click();
    await expect.element(dialog("Message agents")).toBeVisible();
    await expect.element(text).toHaveValue("");
    await text.click();
    await userEvent.keyboard("{Escape}");
    await expect.element(text).not.toBeInTheDocument();

    await toOne();
    await expect.element(text).toHaveValue("For your eyes only");
    await expect.element(page.getByRole("radio").first()).toBeChecked();
  });

  it("keeps the name of a fork out of a new agent", async () => {
    using _engine = engine();
    await page.viewport(1400, 900);
    await using _screen = await village();
    const agent = await vi.waitFor(() => {
      const first = villageStore.getState().snapshot?.agents[0];
      if (!first) throw new Error("Waiting for the agents");
      return first;
    });
    const name = page.getByRole("textbox", { name: "Name (optional)" });
    useLaunch.setState({ request: { kind: "fork", agent } });
    await name.fill("Second try");
    await run("New agent");
    await expect.element(dialog("New agent")).toBeVisible();
    await expect.element(name).toHaveValue("");
    useLaunch.setState({ request: { kind: "fork", agent } });
    await expect.element(dialog("Fork agent")).toBeVisible();
    await expect.element(name).toHaveValue("Second try");
  });

  it("keeps a new name, not the role the agent had when Edit was open", async () => {
    const snapshot = snapshotFixture();
    using requests = engine(snapshot);
    await page.viewport(1400, 900);
    await using _screen = await village();
    const name = page.getByRole("textbox", { name: "Name" });
    const role = page.getByRole("combobox", { name: "Role" });
    openAgentSheet(LEAD, true);
    await name.fill("Harbour master");
    await run("New agent");
    await expect.element(name).not.toBeInTheDocument();

    // Somebody else gives it a role meanwhile.
    Object.assign(snapshot.agents[0]!, { overrides: { name: "Old name", role: "boss" } });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() =>
      expect(villageStore.getState().snapshot?.agents[0]?.overrides?.role).toBe("boss"),
    );
    await userEvent.keyboard("{Escape}");
    openAgentSheet(LEAD, true);
    await expect.element(name).toHaveValue("Harbour master");
    await expect.element(role).toHaveValue("boss");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await vi.waitFor(() =>
      expect(requests).toHaveBeenCalledWith(
        "/api/agentville/overrides/" + encodeURIComponent(LEAD),
        expect.objectContaining({
          body: JSON.stringify({ name: "Harbour master", role: "boss", parentId: null }),
        }),
      ),
    );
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
