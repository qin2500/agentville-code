/** The agent menu, opening an agent in an external (recording, fake) terminal, and pushed notices. */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import { api, claudeId, expect, IDS, openVillage, row, test } from "./fixtures.ts";

type Agents = { readonly agents: ReadonlyArray<{ id: string; notice: unknown }> };

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const LEAD = claudeId("leadBuilding");
const DB = claudeId("leadBlocked");
const WORKER = `${LEAD}:sub:worker`;

const openMenu = async (page: Page, id: string, name: string) => {
  await row(page, id).click({ button: "right" });
  const dialog = page.getByRole("dialog", { name });
  await expect(dialog.getByRole("menuitem").first()).toBeVisible();
  return dialog;
};
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** What the fake terminal was asked to run, one entry per window. */
const terminalRuns = (log: string) =>
  NodeFS.existsSync(log)
    ? NodeFS.readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { argv: string[] }).argv)
    : [];

test("right-click shows the header, PR link and grouped actions, from list and tree [parity:D5] [parity:A10]", async ({
  page,
}) => {
  await openVillage(page);
  const menu = await openMenu(page, LEAD, "API Lead");
  await expect(menu.getByRole("heading")).toContainText("API Lead");
  await expect(menu).toContainText(/Building · <?\d+[mhd]/);
  await expect(menu).toContainText(/demo-app · Lead · Claude Code · active <?\d+[mhd] ago/);
  const pr = menu.getByRole("link", { name: "#101" });
  await expect(pr).toHaveAttribute("href", "https://github.com/example/demo-app/pull/101");
  await expect(pr).toHaveAttribute("target", "_blank");
  await expect(menu).not.toContainText("Build the API");
  expect(
    await menu
      .locator("[data-group]")
      .evaluateAll((groups) => groups.map((group) => group.getAttribute("data-group"))),
  ).toEqual(["open", "launch", "manage", "account", "danger"]);
  for (const name of [
    "Open in external terminal",
    "Copy attach command",
    "Fork…",
    "Stop job…",
    "Mark important",
    "Edit…",
    "Hide in village",
  ]) {
    await expect(item(page, name)).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await page.locator("#view-tree").click();
  await page.locator(`[role="treeitem"][data-agent-id="${DB}"]`).click({ button: "right" });
  await expect(page.getByRole("dialog", { name: "DB Lead" })).toBeVisible();
});

test("Shift+F10, the menu key, arrows, Enter and Escape drive the menu [parity:D5] [parity:D15]", async ({
  page,
}) => {
  await openVillage(page);
  const lead = row(page, LEAD);
  await lead.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("dialog", { name: "API Lead" });
  const items = menu.getByRole("menuitem");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await lead.focus();
  await page.keyboard.press("ContextMenu");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("e");
  await expect(item(page, "Edit…")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("heading")).toContainText("Edit API Lead");
  await expect(menu.getByRole("textbox", { name: "Name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // Enter selects a row first; Enter on the selected row opens its menu.
  await lead.focus();
  await page.keyboard.press("Enter");
  await expect(lead).toHaveAttribute("aria-current", "true");
  await expect(menu).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
});

test("closing the menu gives the keyboard back to its row [parity:D15]", async ({ page }) => {
  await openVillage(page);
  const lead = row(page, LEAD);
  await lead.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("dialog", { name: "API Lead" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(lead).toBeFocused();
});

test("copy, important, edit, show and hide reach the engine [parity:B7] [parity:D6] [parity:A6] [parity:D11]", async ({
  page,
  engine,
}) => {
  const overrides = () => {
    const file = NodePath.join(engine.dataDir, "overrides.json");
    if (!NodeFS.existsSync(file)) return undefined;
    return (JSON.parse(NodeFS.readFileSync(file, "utf8")) as Record<string, unknown>)[DB];
  };
  await openVillage(page);
  const db = row(page, DB);

  await openMenu(page, DB, "DB Lead");
  await item(page, "Copy attach command").click();
  await expect.poll(() => clipboard(page)).toBe(`claude attach ${IDS.leadBlocked!.slice(0, 8)}`);

  await openMenu(page, DB, "DB Lead");
  await item(page, "Mark important").click();
  await expect(db.locator('[aria-label="Important"]')).toBeVisible();
  await expect.poll(overrides).toEqual({ important: true });
  await openMenu(page, DB, "DB Lead");
  await item(page, "Unmark important").click();
  await expect(db.locator('[aria-label="Important"]')).toHaveCount(0);
  await expect.poll(overrides).toBeUndefined();

  await openMenu(page, DB, "DB Lead");
  await item(page, "Show in village").click();
  await expect(db).toHaveAttribute("aria-current", "true");
  expect(new URL(page.url()).hash).toBe(`#agent=${encodeURIComponent(DB)}`);

  const menu = await openMenu(page, DB, "DB Lead");
  await item(page, "Edit…").click();
  await menu.getByRole("textbox", { name: "Name" }).fill("Database Lead");
  await menu.getByRole("button", { name: "Save" }).click();
  await expect(db).toContainText("Database Lead");
  await expect.poll(overrides).toEqual({ name: "Database Lead" });

  await openMenu(page, DB, "Database Lead");
  await item(page, "Hide in village").click();
  await expect(db).toHaveCount(0);
  await expect.poll(overrides).toMatchObject({ hidden: true });
  await page.locator("#btn-filters").click();
  await page.getByRole("checkbox", { name: "Show hidden agents" }).check();
  await page.keyboard.press("Escape");
  // Hiding it also deselected it, and only the selection held its folded team open.
  await expect(db).toHaveCount(0);
  await page.getByRole("button", { name: "Expand Big Boss's team" }).click();
  await expect(db).toContainText("Hidden");
  await openMenu(page, DB, "Database Lead");
  await item(page, "Show in village again").click();
  await expect(db).not.toContainText("Hidden");
  await expect.poll(overrides).toEqual({ name: "Database Lead", hidden: false });
});

test("open in external terminal attaches the job in one fake window [parity:B6]", async ({
  page,
  engine,
}) => {
  const log = engine.env.AGENTVILLE_FAKE_TERMINAL_LOG!;
  await openVillage(page);
  const menu = await openMenu(page, LEAD, "API Lead");
  expect(terminalRuns(log)).toEqual([]);
  await item(page, "Open in external terminal").click();
  await expect(menu).toBeHidden();
  await expect.poll(() => terminalRuns(log).length).toBe(1);
  const [argv] = terminalRuns(log);
  expect(argv![0]).toBe(`--directory=${NodePath.join(engine.dir, "work", "demo-app")}`);
  expect(argv![1]).toMatch(/claude$/);
  expect(argv!.slice(2)).toEqual(["attach", IDS.leadBuilding!.slice(0, 8)]);
});

test("a failed open shows the server's message once and stays available [parity:B6]", async ({
  page,
}) => {
  const message = "macOS denied Automation access to the terminal.";
  let calls = 0;
  await page.route("**/api/agentville/open/**", async (route) => {
    calls++;
    await route.fulfill({ status: 502, json: { error: message } });
  });
  await openVillage(page);
  const menu = await openMenu(page, LEAD, "API Lead");
  await item(page, "Open in external terminal").click();
  await expect(menu.getByRole("alert")).toContainText(message);
  await expect(item(page, "Open in external terminal")).toBeEnabled();
  expect(calls).toBe(1);
});

test("live sessions and subagents are refused an external terminal [parity:B6] [parity:D5]", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  const refusal = async (id: string) => {
    const response = await api(page).post(`/open/${encodeURIComponent(id)}`);
    return { status: response.status(), body: await response.text() };
  };
  const solo = await openMenu(page, claudeId("soloTurn"), "Explain the build");
  await expect(item(page, "Open in external terminal")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(solo).toBeHidden();
  expect(await refusal(claudeId("soloTurn"))).toEqual({
    status: 409,
    body: expect.stringContaining("Already running in another terminal"),
  });

  await page.locator("#btn-full").click();
  await page.locator('[data-act="expandall"]').click();
  await row(page, WORKER).click({ button: "right" });
  await expect(item(page, "Edit…")).toBeVisible();
  for (const name of [
    "Open in external terminal",
    "Fork…",
    "Stop job…",
    "Mark important",
    "Copy attach command",
    "Copy resume command",
  ]) {
    await expect(item(page, name)).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  // A double-click offers the menu instead of a terminal it cannot have.
  await row(page, WORKER).dblclick();
  await expect(item(page, "Edit…")).toBeVisible();
  await expect(page.locator("[data-agentville-terminal-pane]")).toHaveCount(0);
  expect(await refusal(WORKER)).toEqual({
    status: 409,
    body: expect.stringContaining("Open its lead instead"),
  });
  expect(terminalRuns(engine.env.AGENTVILLE_FAKE_TERMINAL_LOG!)).toEqual([]);
});

test("a pushed notice marks the row and title, and clears on open [parity:E4] [parity:E3]", async ({
  page,
  engine,
}) => {
  const push = async () => {
    const response = await engine.request("/notify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        session: IDS.leadBlocked,
        title: "Deploy finished",
        message: "See the dashboard",
      }),
    });
    expect(response.status).toBe(200);
  };
  await openVillage(page);
  await push();
  await push();
  const db = row(page, DB);
  await expect(db).toHaveAttribute("data-notice", "true");
  await expect(db).toContainText("Deploy finished (×2)");
  await expect(page).toHaveTitle(/✉ 1/);
  await db.click();
  await expect(db).not.toHaveAttribute("data-notice", "true");
  await expect(db.locator('[role="note"]')).toContainText("See the dashboard");
  await expect(page).not.toHaveTitle(/✉/);
  await engine.until<Agents>("/agents", ({ agents }) =>
    agents.some((agent) => agent.id === DB && !agent.notice),
  );
});
