/**
 * The built-in terminal against the fixture home's fake `claude`, which echoes each line. Ports the
 * intent of the legacy term, term-feel, mux and mux-drag specs. The terminal draws on a canvas, so
 * the screen is read from its screen-reader mirror (`pre.sr-only`).
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";

import type { Page } from "playwright/test";

import type { SandboxEngine } from "../../../../../packages/agentville-engine/testing/sandbox.ts";
import { api, claudeId, expect, IDS, openVillage, row, test } from "./fixtures.ts";

const DB = claudeId("leadBlocked"); // "DB Lead", a background job: `claude attach <short>`
const CI = claudeId("leadCi");
const short = (name: string) => IDS[name]!.slice(0, 8);

interface CliEvent {
  readonly event: "start" | "exit" | "winch";
  readonly argv: ReadonlyArray<string>;
  readonly cols?: number;
  readonly rows?: number;
}

function lines<T>(file: string | undefined): T[] {
  if (!file || !NodeFS.existsSync(file)) return [];
  return NodeFS.readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}
const events = (engine: SandboxEngine) => lines<CliEvent>(engine.env.AGENTVILLE_FAKE_CLAUDE_LOG);
const attaches = (engine: SandboxEngine, name = "leadBlocked") =>
  events(engine).filter((e) => e.event === "start" && e.argv.join(" ") === `attach ${short(name)}`)
    .length;
const winches = (engine: SandboxEngine) =>
  events(engine).filter((e) => e.event === "winch" && e.argv.includes(short("leadBlocked")));

const running = async (page: Page) => {
  const body = (await (await api(page).get("/agents")).json()) as { term: { running: string[] } };
  return body.term.running;
};

const pane = (page: Page, id: string) => page.locator(`[data-agentville-terminal-pane="${id}"]`);
const screen = (page: Page, id: string) => pane(page, id).locator("pre.sr-only");
const stage = (page: Page, name: string) =>
  page.getByRole("region", { name: `Terminal: ${name}`, exact: true });

async function typeLine(page: Page, id: string, text: string) {
  await pane(page, id).locator("textarea.t3-ghostty-input").focus();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

async function ready(page: Page, id: string, name: string) {
  await expect(stage(page, name).getByRole("status").first()).toHaveText("Attached");
  await expect(screen(page, id)).toContainText("fake-claude>");
}

async function open(page: Page, id = DB, name = "DB Lead") {
  await row(page, id).dblclick();
  await ready(page, id, name);
}

test("[parity:B8] [parity:B11] double-click opens the agent's own command; typing echoes, the PTY follows a resize, and Shift+Esc only hides it", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await open(page);
  expect(attaches(engine)).toBe(1);

  await typeLine(page, DB, "hello village");
  await expect(screen(page, DB)).toContainText("echo: hello village");
  // The panel's shortcuts and Esc belong to the terminal while it has the keyboard.
  await page.keyboard.type("vf/jko");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(screen(page, DB)).toContainText("echo: vf/jko");
  await expect(stage(page, "DB Lead")).toBeVisible();

  await typeLine(page, DB, "size");
  await expect(screen(page, DB)).toContainText(/size \d+x\d+/);
  const [, cols, rows] = /size (\d+)x(\d+)/.exec((await screen(page, DB).textContent())!)!;
  await page.setViewportSize({ width: 1640, height: 1100 });
  await expect.poll(() => winches(engine).at(-1)?.cols).toBeGreaterThan(Number(cols));
  await expect.poll(() => winches(engine).at(-1)?.rows).toBeGreaterThan(Number(rows));
  const after = winches(engine).at(-1)!;
  await typeLine(page, DB, "size");
  await expect(screen(page, DB)).toContainText(`size ${after.cols}x${after.rows}`);

  await pane(page, DB).locator("textarea.t3-ghostty-input").focus();
  await page.keyboard.press("Shift+Escape");
  await expect(stage(page, "DB Lead")).toHaveCount(0);
  expect(await running(page)).toContain(DB);

  await row(page, DB).dblclick();
  await expect(screen(page, DB)).toContainText("echo: hello village");
  expect(attaches(engine)).toBe(1);
});

test("[parity:B9] after a reload the terminal reattaches to the same process, shows what was there and asks for a repaint", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await open(page);
  await typeLine(page, DB, "before reload");
  await expect(screen(page, DB)).toContainText("echo: before reload");
  const painted = winches(engine).length;

  await page.reload();
  await row(page, DB).dblclick();
  await expect(screen(page, DB)).toContainText("echo: before reload");
  await expect.poll(() => winches(engine).length).toBeGreaterThan(painted);
  await typeLine(page, DB, "after reload");
  await expect(screen(page, DB)).toContainText("echo: after reload");
  expect(attaches(engine)).toBe(1);
});

test("[parity:B8] a process that exits says so and Start again attaches a new one", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await open(page);
  await typeLine(page, DB, "exit");
  const header = stage(page, "DB Lead");
  await expect(header.getByRole("status").first()).toContainText("Process exited (code 7)");
  await expect.poll(() => running(page)).not.toContain(DB);

  await header.getByRole("button", { name: "Start again" }).click();
  await ready(page, DB, "DB Lead");
  expect(attaches(engine)).toBe(2);
});

test("[parity:B22] Stop ends the PTY on the engine", async ({ page, engine }) => {
  await openVillage(page);
  await open(page);
  await stage(page, "DB Lead").getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => running(page)).not.toContain(DB);
  await expect
    .poll(() =>
      events(engine).some((e) => e.event === "exit" && e.argv.includes(short("leadBlocked"))),
    )
    .toBe(true);
  await expect(stage(page, "DB Lead").getByRole("button", { name: "Start again" })).toBeVisible();
});

test("[parity:B8] opening another agent swaps the pane; coming back keeps the same process and screen", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await open(page);
  await typeLine(page, DB, "first agent");
  await expect(screen(page, DB)).toContainText("echo: first agent");

  await open(page, CI, "CI Lead");
  await expect(screen(page, CI)).toContainText(`fake claude attach ${short("leadCi")}`);
  await expect(pane(page, DB)).toHaveCount(0);
  expect(await running(page)).toEqual(expect.arrayContaining([DB, CI]));

  await row(page, DB).dblclick();
  await expect(screen(page, DB)).toContainText("echo: first agent");
  expect(attaches(engine)).toBe(1);
  expect(attaches(engine, "leadCi")).toBe(1);
});

test("[parity:B6] [parity:B8] a session already running elsewhere opens its menu, not a second process", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await row(page, claudeId("soloTurn")).dblclick();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.locator("[data-agentville-terminal-pane]")).toHaveCount(0);
  expect(await running(page)).not.toContain(claudeId("soloTurn"));
  expect(events(engine).filter((e) => e.event === "start")).toHaveLength(0);
});

test("[parity:B13] pop out ends the embedded attach and opens the same command in the terminal app", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await open(page);
  await stage(page, "DB Lead").getByRole("button", { name: "Pop out to kitty" }).click();
  await expect(stage(page, "DB Lead")).toHaveCount(0);
  const opened = () =>
    lines<{ argv: string[] }>(engine.env.AGENTVILLE_FAKE_TERMINAL_LOG).map((w) => w.argv.slice(-2));
  await expect.poll(opened).toEqual([["attach", short("leadBlocked")]]);
  await expect.poll(() => running(page)).not.toContain(DB);
});

test("[parity:B12] [parity:B15] split panes: keys move focus, the divider resizes, a bar drag swaps, and closing one keeps the other", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await open(page);
  await typeLine(page, DB, "left side");
  await expect(screen(page, DB)).toContainText("echo: left side");

  await stage(page, "DB Lead").getByRole("button", { name: "Observe", exact: true }).click();
  const panes = page.locator("[data-mux-pane]");
  await expect(panes).toHaveCount(2);
  await expect(panes.first()).toHaveAttribute("data-mux-pane", DB);
  const other = (await panes.nth(1).getAttribute("data-mux-pane"))!;
  await expect(panes.nth(1)).toHaveAttribute("data-focused", "");
  await expect(screen(page, other)).toContainText("fake-claude>");

  const mac = await page.evaluate(() => navigator.platform.startsWith("Mac"));
  await pane(page, other).locator("textarea.t3-ghostty-input").focus();
  await page.keyboard.press(mac ? "Meta+Alt+ArrowLeft" : "Control+Alt+ArrowLeft");
  await expect(panes.first()).toHaveAttribute("data-focused", "");

  const divider = page.getByRole("separator", { name: "Resize panes" });
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await divider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "55");

  const from = (await panes.first().locator("[data-mux-bar]").boundingBox())!;
  const to = (await panes.nth(1).boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(page.locator("[data-mux-drop]")).toHaveAttribute("data-mux-drop", "swap");
  await page.mouse.up();
  await expect(panes.nth(1)).toHaveAttribute("data-mux-pane", DB);
  await expect(screen(page, DB)).toContainText("echo: left side");

  await panes
    .first()
    .getByRole("button", { name: /^Close the .+ pane$/ })
    .click();
  await expect(panes).toHaveCount(1);
  await expect(panes).toHaveAttribute("data-mux-pane", DB);
  await typeLine(page, DB, "still here");
  await expect(screen(page, DB)).toContainText("echo: still here");
  expect(attaches(engine)).toBe(1);
});

test("[parity:B12] the previous-pane key stays in the terminal", async ({ page }) => {
  await openVillage(page);
  const mac = await page.evaluate(() => navigator.platform.startsWith("Mac"));
  await open(page);
  await stage(page, "DB Lead").getByRole("button", { name: "Observe", exact: true }).click();
  const panes = page.locator("[data-mux-pane]");
  await expect(panes.nth(1)).toHaveAttribute("data-focused", "");
  await panes.nth(1).locator("textarea.t3-ghostty-input").focus();
  await page.keyboard.press(mac ? "Meta+BracketLeft" : "Control+Shift+BracketLeft");
  await expect(panes.first()).toHaveAttribute("data-focused", "");
});

test("[parity:B12] [parity:B15] a row dragged from the Team panel opens beside the pane it is dropped on", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await open(page);
  const panes = page.locator("[data-mux-pane]");
  await expect(panes).toHaveCount(1);

  const from = (await row(page, CI).boundingBox())!;
  const to = (await panes.first().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width * 0.9, to.y + to.height / 2, { steps: 12 });
  await expect(page.locator("[data-mux-drop]")).toHaveAttribute("data-mux-drop", "right");
  await page.mouse.up();

  await expect(panes).toHaveCount(2);
  await expect(panes.first()).toHaveAttribute("data-mux-pane", DB);
  await expect(panes.nth(1)).toHaveAttribute("data-mux-pane", CI);
  await expect(screen(page, CI)).toContainText("fake-claude>");
  expect(attaches(engine, "leadCi")).toBe(1);
});
