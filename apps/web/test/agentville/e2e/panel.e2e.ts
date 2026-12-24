// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import { api, claudeId, expect, LOOKED, openVillage, test } from "./fixtures.ts";

const UNREACHABLE = "Can't reach the Agentville engine";
const projectId = NodeCrypto.randomUUID();
let created = false;

async function changeProject(page: Page, change: Record<string, unknown>) {
  const origin = `http://127.0.0.1:${process.env.AVC_E2E_WEB_PORT}`;
  const response = await page.request.post(`${origin}/api/projects/mutate`, {
    headers: { origin },
    data: { commandId: NodeCrypto.randomUUID(), projectId, ...change },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

// The server outlives this file, and its threads would join the next test's agents.
test.afterAll(async ({ browser, session }) => {
  if (!created) return;
  const page = await browser.newPage({ storageState: session });
  await changeProject(page, { type: "project.delete", force: true });
  await page.close();
});

test("a Replay thread joins the Team panel and the village, and nobody else disappears [parity:C14]", async ({
  page,
  engine,
}) => {
  // The list fills the page until somebody docks it, and then there is no village to look at.
  await page.addInitScript(() => localStorage.setItem("va.panel", '"docked"'));
  await openVillage(page);
  const before = await page.locator("[data-agent-id]").count();
  // The free replay provider is the only one on: its threads reach the engine without a provider.
  const workspaceRoot = NodePath.join(engine.dir, "replay-demo");
  NodeFS.mkdirSync(workspaceRoot);
  await changeProject(page, { type: "project.create", title: "replay-demo", workspaceRoot });
  created = true;
  await page.getByRole("button", { name: "New thread", exact: true }).click();
  const composer = page.getByRole("textbox").last();
  await composer.fill("Give me a short tour");
  await composer.press("Enter");
  await expect(page.getByText("This turn is a replay.", { exact: false })).toBeVisible({
    timeout: 60_000,
  });

  const replay = async () => {
    const { agents } = (await (await api(page).get("/agents")).json()) as {
      agents: ReadonlyArray<{ id: string; provider: string | null; name: string }>;
    };
    return agents.filter((agent) => agent.id.startsWith("t3:"));
  };
  // Only a name that someone chose leaves the app: this thread has none.
  await expect
    .poll(replay, { timeout: 30_000 })
    .toEqual([expect.objectContaining({ provider: null, name: "Agentville Code thread" })]);
  const { id } = (await replay())[0]!;

  await openVillage(page);
  // The page calls it what the sidebar does: the first message, which the engine never gets.
  const title = "Give me a short tour";
  const row = page.locator(`[data-agent-id="${id}"]`);
  await expect(row).toContainText(title);
  await expect(page.getByRole("navigation", { name: "Threads" })).toContainText(title);
  await row.click();
  await expect(page.locator("[data-village-labels] .tag.sel")).toContainText(title);
  expect(await (await api(page).get("/agents")).text()).not.toContain(title);
  // The same answer about a chat that this page doesn't hold.
  await page.route("**/api/agentville/agents", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { agents: Array<Record<string, unknown>> };
    for (const agent of body.agents)
      if (agent.id === id) agent.t3 = { environmentId: "another-computer", threadId: "chat" };
    await route.fulfill({ response, json: body });
  });
  await expect(row).toContainText("New thread");
  await page.unroute("**/api/agentville/agents");
  await expect(row).toContainText(title);
  await expect(page.locator(`[data-agent-id="${claudeId("boss")}"]`)).toBeVisible();
  expect(await page.locator("[data-agent-id]").count()).toBeGreaterThanOrEqual(before);
  await expect(page.getByText(UNREACHABLE, { exact: false })).toHaveCount(0);
  await expect(page.getByText("Village unavailable", { exact: false })).toHaveCount(0);

  // A thread named in "New agent" has one, there and in the village.
  await page.getByRole("button", { name: "New agent", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New agent" });
  await dialog
    .locator("select")
    .filter({ has: page.locator('option[value="thread"]') })
    .selectOption("thread");
  await dialog.getByRole("textbox", { name: "Prompt" }).fill("Write the release notes");
  await dialog.locator('input[name="name"]').fill("Release notes");
  await dialog.getByRole("button", { name: "Start thread" }).click(LOOKED);
  await expect(dialog).toBeHidden();
  await expect
    .poll(replay, { timeout: 30_000 })
    .toContainEqual(expect.objectContaining({ name: "Release notes" }));
});

test("one agent the page can't read is left out, and the rest stay", async ({ page }) => {
  await page.route("**/api/agentville/agents", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { agents: Array<Record<string, unknown>> };
    for (const agent of body.agents) if (agent.id === claudeId("leadCi")) agent.name = 42;
    await route.fulfill({ response, json: body });
  });
  await openVillage(page);
  await expect(page.locator(`[data-agent-id="${claudeId("boss")}"]`)).toBeVisible();
  await expect(page.locator(`[data-agent-id="${claudeId("leadCi")}"]`)).toHaveCount(0);
  await expect(page.getByText(UNREACHABLE, { exact: false })).toHaveCount(0);
});
