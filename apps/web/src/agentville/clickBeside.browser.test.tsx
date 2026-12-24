/** A click beside a dialog: one that a person types in stays open, as in Agentville. */
import "../index.css";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import Fleet from "./fleet/Fleet";
import { GatewayHost } from "./gateway/GatewayHost";
import { mockEngine, outgoing } from "./gateway/mockEngine.fixture";
import { useLaunch } from "./launch/actions";
import LaunchDialog from "./launch/LaunchDialog";
import { AgentMenu } from "./menu/AgentMenu";
import { openAgentMenu, openAgentSheet } from "./menu/events";
import { snapshotFixture } from "./settings/snapshot.fixture";
import { villageStore } from "./village/store";

const choices = { models: [""], efforts: [""], modes: [""], promptMax: 8000, nameMax: 80 };
const { fleet, agents } = snapshotFixture();
const engine = () =>
  mockEngine({ outbox: [outgoing("Late invoices", 600)] }, 200, {
    agents: { fleet, agents },
    "fleet/preview": {
      targets: [],
      relayed: [],
      excluded: { hidden: 0, resting: 0 },
      commands: [],
      template: "Commit your work.",
    },
    "act/options": {
      ...choices,
      projects: [],
      defaultProvider: "claude",
      providers: { claude: { ...choices, label: "Claude", available: true } },
    },
  });

async function app() {
  // The size of the app's window when it is opened first.
  await page.viewport(1100, 780);
  useLaunch.setState({ request: null });
  const screen = await render(
    <>
      <LaunchDialog />
      <Fleet />
      <AgentMenu />
      <GatewayHost />
    </>,
  );
  await expect.element(card).toBeVisible();
  return screen;
}

const card = page.getByRole("dialog", { name: "Example wants to send to robin" });
/** A press and a click there, on whatever is on top. */
const clickBeside = () => userEvent.click(document.body, { position: { x: 8, y: 400 } });

it.each([
  ["New agent", "New agent", "Prompt"],
  ["Message agents…", "Message agents", "Message"],
])("%s stays open, and the message card beside it takes one click", async (open, name, label) => {
  using sent = engine();
  await using _screen = await app();
  await page.getByRole("button", { name: open, exact: true }).click();
  const dialog = page.getByRole("dialog", { name, exact: true });
  const field = dialog.getByRole("textbox", { name: label, exact: true });
  await field.fill("Half a sentence");
  await clickBeside();

  // At this size there is only room for the folded card.
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect.element(card.getByRole("button", { name: "Approve and send" })).toBeVisible();
  await card.getByRole("button", { name: "Hold" }).click();
  await expect.poll(() => sent.decisions).toEqual(["hold Late invoices"]);
  await expect.element(field).toHaveValue("Half a sentence");

  await clickBeside();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
});

it.each(["Prep for internet loss", "Prep for laptop reboot", "Resume"])(
  "%s stays open, like every dialog with a text to write",
  async (name) => {
    using _engine = engine();
    await using _screen = await app();
    await page.getByRole("button", { name: /^Fleet/ }).click();
    await page.getByRole("button", { name: new RegExp("^" + name) }).click();
    const field = page.getByRole("dialog", { name }).getByRole("textbox", { name: "Message" });
    await field.fill("Half a sentence");
    await clickBeside();
    await expect.element(field).toHaveValue("Half a sentence");
    await userEvent.keyboard("{Escape}");
    await expect.element(field).not.toBeInTheDocument();
  },
);

it("Edit stays open", async () => {
  using _engine = engine();
  await using _screen = await app();
  openAgentSheet(villageStore.getState().snapshot!.agents[0]!.id, true);
  const field = page.getByRole("textbox", { name: "Name", exact: true });
  await field.fill("Half a name");
  await clickBeside();
  await expect.element(field).toHaveValue("Half a name");
  await userEvent.keyboard("{Escape}");
  await expect.element(field).not.toBeInTheDocument();
});

it("Fleet actions and an agent's menu close", async () => {
  using _engine = engine();
  await using _screen = await app();
  await page.getByRole("button", { name: /^Fleet/ }).click();
  const actions = page.getByRole("dialog", { name: "Fleet actions" });
  await expect.element(actions).toBeVisible();
  await clickBeside();
  await expect.element(actions).not.toBeInTheDocument();

  openAgentMenu(villageStore.getState().snapshot!.agents[0]!.id, { x: 300, y: 200 });
  await expect.element(page.getByRole("menuitem").first()).toBeVisible();
  await clickBeside();
  await expect.element(page.getByRole("menuitem").first()).not.toBeInTheDocument();
});
