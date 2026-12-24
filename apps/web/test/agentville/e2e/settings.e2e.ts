/**
 * The Agentville settings page, the palette's agents and commands, and the Helper pop-up, in the
 * whole app. Each change is read back from the engine, not from the page that made it.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Locator, Page } from "playwright/test";

import { claudeId, expect, openVillage, test, upstreamModule } from "./fixtures.ts";

const { prepareHome } = await upstreamModule<{
  readonly prepareHome: (dir: string) => Record<string, string>;
}>("e2e/helpers.mjs");

test.use({
  engineHome: {
    make: (dir: string) => {
      const env = prepareHome(dir);
      const home = NodePath.join(dir, "gateway");
      const data = NodePath.join(dir, "data");
      for (const folder of [home, data]) NodeFS.mkdirSync(folder, { recursive: true });
      // Set up, but never started.
      NodeFS.writeFileSync(
        NodePath.join(data, "gateway.json"),
        JSON.stringify({ name: "Front desk", home, workdir: home, keepAlive: false }),
      );
      return env;
    },
  },
});

const box = (page: Page, name: string) => page.getByRole("checkbox", { name });

/** Flips a setting. The control changes only once the engine has answered, so wait for that. */
async function flip(control: Locator, to: boolean) {
  await expect(control).toBeEnabled();
  await expect(control).toBeChecked({ checked: !to });
  await control.click();
  await expect(control).toBeChecked({ checked: to });
}

/** Opens the palette, types and waits for the row it should run. */
async function search(page: Page, query: string, row: RegExp) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill(query);
  const option = page.getByRole("option", { name: row }).first();
  await expect(option).toBeVisible();
  return option;
}

test("changes on the settings page reach the engine and are there after a reload [parity:J2] [parity:G6] [parity:H1]", async ({
  page,
  engine,
}) => {
  const enabled = async (path: string) => (await engine.json<{ enabled: boolean }>(path)).enabled;
  await page.goto("/settings/agentville");
  const autoSwitch = page.getByRole("switch", { name: "Auto-switch" });
  await expect(autoSwitch).toBeVisible({ timeout: 90_000 });

  await flip(box(page, "Helper (Haiku)"), true);
  await expect.poll(() => enabled("/helper")).toBe(true);
  const spend = () => engine.json<{ autoSwitch: { enabled: boolean } }>("/spend?minutes=60");
  const before = (await spend()).autoSwitch.enabled;
  await flip(autoSwitch, !before);
  await expect.poll(async () => (await spend()).autoSwitch.enabled).toBe(!before);
  for (const [name, path] of [
    ["Pause agents when all accounts are out", "/usage-pause"],
    ["Tell parents to resume subagents stopped by limits", "/sub-limit"],
    ["Compact large idle jobs when switching", "/switch-compact"],
  ] as const) {
    const was = await enabled(path);
    await flip(box(page, name), !was);
    await expect.poll(() => enabled(path), name).toBe(!was);
  }

  // A test engine runs no timers, so it reads its gateway file only when something asks for it.
  await engine.json("/gateway/status");
  const seconds = page.getByRole("spinbutton", { name: /^Messages your agents send/ });
  await expect(seconds).toBeEnabled({ timeout: 15_000 });
  await seconds.fill("40");
  await seconds.press("Enter");
  await expect
    .poll(
      async () =>
        (await engine.json<{ autoSendSeconds: number }>("/gateway/status")).autoSendSeconds,
    )
    .toBe(40);

  // The settings sidebar has a Providers button too.
  await page.locator("#agentville-providers").getByRole("button", { name: "Providers" }).click();
  const dialog = page.getByRole("dialog", { name: "Providers and handoffs" });
  await dialog.getByLabel("Handoff when out").selectOption("ask");
  await expect
    .poll(async () => (await engine.json<{ handoff: { mode: string } }>("/providers")).handoff.mode)
    .toBe("ask");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await expect(box(page, "Hide quiet projects")).toHaveCount(1);
  await box(page, "Hide quiet projects").uncheck();

  await page.reload();
  await expect(autoSwitch).toBeChecked({ checked: !before, timeout: 90_000 });
  await expect(box(page, "Helper (Haiku)")).toBeChecked();
  await expect(seconds).toHaveValue("40");
  await expect(box(page, "Hide quiet projects")).not.toBeChecked();
  // The village reads the same choice.
  await openVillage(page);
  expect(await page.evaluate(() => localStorage.getItem("va.hideQuiet"))).toBe("false");
});

test("the palette finds an agent from another page and selects it in the village [parity:D13]", async ({
  page,
}) => {
  const lead = claudeId("leadBuilding");
  await page.goto("/settings/agentville");
  await expect(page.getByRole("switch", { name: "Auto-switch" })).toBeVisible({ timeout: 90_000 });
  const option = await search(page, "api lead", /API Lead/);
  await expect(option).toContainText("demo-app");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/village#agent=/);
  await expect(page.locator(`[data-av-row][data-id="${lead}"]`)).toHaveAttribute(
    "aria-current",
    "true",
    { timeout: 60_000 },
  );

  // And from the village itself.
  await search(page, "db lead", /DB Lead/);
  await page.keyboard.press("Enter");
  await expect(page.locator(`[data-av-row][data-id="${claudeId("leadBlocked")}"]`)).toHaveAttribute(
    "aria-current",
    "true",
  );
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe(`#agent=${claudeId("leadBlocked")}`);
});

test("the palette opens a village pop-up and the settings page from anywhere", async ({ page }) => {
  await page.goto("/settings/agentville");
  await expect(page.getByRole("switch", { name: "Auto-switch" })).toBeVisible({ timeout: 90_000 });
  await (await search(page, "fleet actions", /^Fleet actions/)).click();
  await expect(page).toHaveURL(/\/village/);
  const fleet = page.getByRole("dialog", { name: "Fleet actions" });
  await expect(fleet).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(fleet).toHaveCount(0);
  await (await search(page, "agentville settings", /^Agentville settings/)).click();
  await expect(page).toHaveURL(/\/settings\/agentville/);
  await expect(page.getByRole("heading", { name: "Accounts and usage" })).toBeVisible();
});

test("Escape and a click elsewhere close the Helper pop-up [parity:J2]", async ({ page }) => {
  await openVillage(page);
  const helper = box(page, "Helper (Haiku)");
  for (const close of [() => page.keyboard.press("Escape"), () => page.mouse.click(720, 700)]) {
    await page.getByRole("button", { name: "Helper", exact: true }).click();
    await expect(helper).toBeVisible();
    await close();
    await expect(helper).toHaveCount(0);
  }
});
