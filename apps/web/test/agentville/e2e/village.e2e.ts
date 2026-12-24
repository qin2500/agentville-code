/**
 * The village canvas against the real engine (ports of the legacy engine, harbour, city-cap,
 * plan-sync and world-picker specs). A dev build exposes `canvas.describe()`: what the last frame
 * drew, in canvas CSS pixels.
 */
import type { Page } from "playwright/test";

import type { SandboxEngine } from "../../../../../packages/agentville-engine/testing/sandbox.ts";
import {
  api,
  claudeId,
  expect,
  openVillage,
  row,
  test,
  LOOKED,
  reload as reloadPage,
} from "./fixtures.ts";

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
interface Scene {
  readonly camera: { readonly x: number; readonly y: number; readonly z: number };
  readonly selected: string | null;
  readonly loop: { readonly fps: number };
  readonly agents: ReadonlyArray<{ readonly id: string; readonly rect: Box | null }>;
  readonly projects: ReadonlyArray<{
    readonly name: string;
    readonly tiles: Box;
    readonly berths: ReadonlyArray<{ readonly pr: string }>;
  }>;
}
type Described = HTMLCanvasElement & { describe?: () => Scene };

const canvas = (page: Page) => page.locator('canvas[aria-label^="Village"]');
const scene = (page: Page) =>
  canvas(page).evaluate((element) => (element as Described).describe?.() ?? null);
const drawn = async (page: Page) =>
  (await scene(page))?.agents.filter((agent) => agent.rect).map((agent) => agent.id) ?? [];
const tiles = async (page: Page) =>
  Object.fromEntries((await scene(page))?.projects.map((p) => [p.name, p.tiles]) ?? []);
const projects = async (page: Page) => Object.keys(await tiles(page)).sort();

/** The village beside a docked panel; the full panel covers it. */
async function open(page: Page, path = "/village") {
  await openVillage(page, path);
  await expect.poll(async () => (await drawn(page)).length).toBeGreaterThan(0);
}

async function reload(page: Page) {
  await reloadPage(page);
  await expect.poll(async () => (await drawn(page)).length).toBeGreaterThan(0);
}

/** A point on screen that only this villager covers, once it has stopped moving. */
async function villager(page: Page, id: string) {
  const find = () =>
    canvas(page).evaluate((element, wanted) => {
      const agents = (element as Described).describe?.().agents ?? [];
      const own = agents.find((agent) => agent.id === wanted)?.rect;
      if (!own) return null;
      const bounds = element.getBoundingClientRect();
      for (const fy of [0.5, 0.7, 0.3, 0.9]) {
        for (const fx of [0.5, 0.3, 0.7]) {
          const x = own.x + own.w * fx;
          const y = own.y + own.h * fy;
          const shared = agents.some(
            ({ id: other, rect: r }) =>
              other !== wanted && r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h,
          );
          const at = { x: bounds.left + x, y: bounds.top + y };
          if (!shared && document.elementFromPoint(at.x, at.y) === element) return at;
        }
      }
      return null;
    }, id);
  let previous = "";
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await find());
        const stable = now !== "null" && now === previous;
        previous = now;
        return stable;
      },
      { intervals: [200] },
    )
    .toBe(true);
  return (await find())!;
}

type Agent = Record<string, unknown> & { id: string; project: string };
const GAPS = [0, 40, 80, 120, 160, 220, 300, 400]; // ms between the clicks of a double click
/** One press; `clickCount` 2 is the second of a double click, wherever the pointer is by then. */
async function press(page: Page, { x, y }: { x: number; y: number }, clickCount: number) {
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount });
  await page.mouse.up({ clickCount });
}
/** Changes what the page reads from the engine, poll by poll. */
const withAgents = (page: Page, edit: (agents: Agent[]) => void) =>
  page.route("**/api/agentville/agents", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { agents: Agent[] };
    edit(body.agents);
    await route.fulfill({ response, json: body });
  });
function clone(agents: Agent[], id: string, project: string, bucket: string, ageDays: number) {
  const base = agents.find((agent) => agent.project === "demo-app")!;
  const at = Date.now() - ageDays * 86_400_000;
  agents.push({
    ...base,
    id,
    name: id,
    project,
    bucket,
    severity: null,
    parentId: null,
    live: false,
    important: false,
    since: at,
    lastActivityAt: at,
    prs: [],
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("va.panel") === null) localStorage.setItem("va.panel", '"docked"');
  });
});

test.describe("villagers", () => {
  // A still village: nobody walks away between reading a position and clicking it.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("agentville.still", "true"));
  });

  test("[parity:C4] selecting a row marks the villager; clicking a villager selects its row; open ground deselects", async ({
    page,
  }) => {
    await open(page);
    // Clicks come first: the whole town is in view until a row selection moves the camera.
    const solo = claudeId("soloTurn");
    const point = await villager(page, solo);
    await page.mouse.click(point.x, point.y);
    await expect(row(page, solo)).toHaveAttribute("aria-current", "true");
    await expect.poll(async () => (await scene(page))?.selected).toBe(solo);

    await canvas(page).click({ position: { x: 8, y: 8 } });
    await expect(page.locator('[data-av-row][aria-current="true"]')).toHaveCount(0);
    await expect(page).not.toHaveURL(/#agent=/);

    const boss = claudeId("boss");
    await row(page, boss).click();
    await expect.poll(async () => (await scene(page))?.selected).toBe(boss);
    await expect(page.locator("[data-village-labels] .tag.sel")).toContainText("Big Boss");
  });

  test("[parity:C4] [parity:D5] right-clicking a villager opens its menu, and what it does reaches the engine", async ({
    page,
  }) => {
    await open(page);
    const solo = claudeId("soloTurn");
    const point = await villager(page, solo);
    await page.mouse.click(point.x, point.y, { button: "right" });
    await page.getByRole("menuitem", { name: "Mark important" }).click();
    await expect
      .poll(async () => {
        const body = (await (await api(page).get("/agents")).json()) as {
          agents: Array<{ id: string; important?: boolean }>;
        };
        return body.agents.find((agent) => agent.id === solo)?.important;
      })
      .toBe(true);
    await expect(row(page, solo).getByLabel("Important")).toBeVisible();
  });

  test("[parity:C4] [parity:B8] double-clicking a villager opens its terminal", async ({
    page,
  }) => {
    await open(page);
    const db = claudeId("leadBlocked");
    const point = await villager(page, db);
    await page.mouse.dblclick(point.x, point.y);
    await expect(page.getByRole("region", { name: "Terminal: DB Lead" })).toBeVisible();
    await expect(page.locator(`[data-agentville-terminal-pane="${db}"] pre.sr-only`)).toContainText(
      "fake-claude>",
    );
  });

  for (const gap of GAPS) {
    test(`[parity:C4] a double click opens the villager under its first click, the clicks ${gap} ms apart`, async ({
      page,
    }) => {
      await open(page);
      const [db, solo] = [claudeId("leadBlocked"), claudeId("soloTurn")];
      const [first, second] = [await villager(page, db), await villager(page, solo)];
      await press(page, first, 1);
      await page.waitForTimeout(gap);
      await press(page, second, 2); // as if the other one had walked there
      await expect(page.getByRole("region", { name: "Terminal: DB Lead" })).toBeVisible();
      await expect(row(page, db)).toHaveAttribute("aria-current", "true");
      await expect(page.getByRole("region", { name: /^Terminal: / })).toHaveCount(1);
    });
  }

  test("[parity:C4] a villager that comes under the second click after one on open ground doesn't open", async ({
    page,
  }) => {
    await open(page);
    const [db, solo] = [claudeId("leadBlocked"), claudeId("soloTurn")];
    const [passer, other] = [await villager(page, db), await villager(page, solo)];
    const bounds = (await canvas(page).boundingBox())!;
    await press(page, { x: bounds.x + 8, y: bounds.y + 8 }, 1);
    await press(page, passer, 2);
    await expect(page.locator('[data-av-row][aria-current="true"]')).toHaveCount(0);
    expect((await scene(page))?.selected).toBeNull();
    // The next double click is a new one, and opens only its own agent.
    await page.mouse.dblclick(other.x, other.y);
    await expect(row(page, solo)).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("region", { name: "Terminal: DB Lead" })).toHaveCount(0);
  });
});

test("[parity:D15] the village animates by default; Still village and reduced motion stop it, and Still persists", async ({
  page,
}) => {
  await open(page);
  const fps = async () => (await scene(page))?.loop.fps;
  await expect.poll(fps).toBeGreaterThan(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(fps).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(fps).toBeGreaterThan(0);

  await page.getByRole("checkbox", { name: "Still village" }).check();
  await expect.poll(fps).toBe(0);
  await reload(page);
  await expect(page.getByRole("checkbox", { name: "Still village" })).toBeChecked();
  await expect.poll(fps).toBe(0);
});

test("[parity:C5] the zoom is remembered across a reload", async ({ page }) => {
  await open(page);
  const zoom = async () => (await scene(page))?.camera.z;
  const start = (await zoom())!;
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(zoom).toBeGreaterThan(start);
  const zoomed = await zoom();
  await reload(page);
  await expect.poll(zoom).toBe(zoomed);
});

test("[parity:C2] a project coming and going moves nothing else, returns to its own place, and survives a reload", async ({
  page,
}) => {
  let extra = true;
  await withAgents(page, (agents) => {
    if (extra) clone(agents, "new-x-1", "new-x", "building", 0);
  });
  await open(page);
  await expect.poll(() => projects(page)).toContain("new-x");
  const first = await tiles(page);
  const { "new-x": _, ...others } = first;

  extra = false;
  await expect.poll(() => projects(page)).not.toContain("new-x");
  expect(await tiles(page)).toEqual(others);
  extra = true;
  await expect.poll(() => tiles(page)).toEqual(first);
  await reload(page);
  await expect.poll(() => tiles(page)).toEqual(first);
});

test("[parity:C9] quiet projects fold away behind a note; Show brings them back and stays that way", async ({
  page,
}) => {
  await withAgents(page, (agents) => {
    clone(agents, "quiet-a", "old-alpha", "resting", 3);
    clone(agents, "quiet-b", "old-beta", "resting", 9);
  });
  await open(page);
  const note = page.locator("[data-village-quiet]");
  await expect(note).toContainText("2 quiet projects hidden");
  await expect.poll(() => projects(page)).toContain("demo-app");
  expect(await projects(page)).not.toContain("old-alpha");
  const before = await tiles(page);

  await note.getByRole("button", { name: "Show" }).click();
  await expect
    .poll(() => projects(page))
    .toEqual(expect.arrayContaining(["old-alpha", "old-beta"]));
  await expect(note).toBeHidden();
  expect(await tiles(page)).toMatchObject(before);
  await reload(page);
  await expect.poll(() => projects(page)).toContain("old-beta");
});

test("[parity:C9] zoomed out to the map, projects show as signs instead of name tags", async ({
  page,
}) => {
  await open(page);
  await expect
    .poll(async () => {
      await page.getByRole("button", { name: "Zoom out" }).click();
      return (await scene(page))?.camera.z;
    })
    .toBeLessThanOrEqual(0.5);
  await expect(
    page.locator("[data-village-labels] .sign").filter({ hasText: "demo-app" }),
  ).toBeVisible();
  await expect(page.locator("[data-village-labels] .tag")).toHaveCount(0);
});

test("[parity:C11] [parity:C13] an open PR lies in the harbour, and the dock sheet lists it and leads to its agent", async ({
  page,
}) => {
  await open(page);
  await expect
    .poll(async () => (await scene(page))?.projects.flatMap((p) => p.berths.map((b) => b.pr)))
    .toContain("101");
  const { dock } = (await (await api(page).get("/agents")).json()) as {
    dock: { loading: unknown[]; total: number; level: number };
  };
  expect(dock.loading).toHaveLength(1);

  await page.getByRole("button", { name: "Dock", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "The dock" });
  await expect(sheet).toContainText(
    `1 loading · 0 delivered today · ${dock.total} delivered in all · Dock level ${dock.level}`,
  );
  await expect(sheet.getByRole("link", { name: /#101$/ })).toHaveAttribute(
    "href",
    "https://github.com/example/demo-app/pull/101",
  );
  await expect(sheet).toContainText("7/10 checks");
  await expect(sheet).toContainText("Checks failing");
  await sheet.getByRole("button", { name: "API Lead" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(row(page, claudeId("leadBuilding"))).toHaveAttribute("aria-current", "true");
});

const settings = (page: Page) =>
  page.locator("details", { has: page.locator('input[type="number"][max="500"]') });
const worldSelect = (page: Page) => settings(page).locator("select");

test("[parity:C18] [parity:C10] the world and the city cap chosen in the picker persist across a reload", async ({
  page,
}) => {
  await open(page);
  await settings(page).locator("summary").click();
  await expect(worldSelect(page)).toHaveValue("agentville.fantasy");
  await worldSelect(page).selectOption("agentville.base");
  await settings(page).getByRole("spinbutton").fill("12");
  await settings(page).getByRole("spinbutton").press("Enter");
  await reload(page);
  await settings(page).locator("summary").click();
  await expect(worldSelect(page)).toHaveValue("agentville.base");
  await expect(settings(page).getByRole("spinbutton")).toHaveValue("12");
});

test("[parity:C18] ?world= wins for the visit without being saved, and an unknown one falls back", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open(page, "/village?world=agentville.base");
  await expect(worldSelect(page)).toHaveValue("agentville.base");
  expect(await page.evaluate(() => localStorage.getItem("va.world.mod"))).toBeNull();
  await open(page, "/village?world=a.b.demo");
  await expect(worldSelect(page)).toHaveValue("agentville.fantasy");
  expect(errors).toEqual([]);
});

test.describe("town layout sync", () => {
  test.use({ engineEnv: { AGENTVILLE_WORLD_PLAN: "1" } });

  type Plan = { keys?: Record<string, { rev: number; value: Record<string, unknown> }> };
  const layoutKey = (plan: Plan) =>
    Object.keys(plan.keys ?? {}).find((key) => /^va\.engine2\.world/.test(key));

  /** Turns sync on, then opens a window whose own town differs from the engine's copy. */
  async function differentTown(page: Page, engine: SandboxEngine) {
    const puts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().endsWith("/world-plan")) puts.push("PUT");
    });
    await open(page);
    expect(puts).toEqual([]);
    await settings(page).locator("summary").click();
    // The page reloads to start syncing, so `check()` would wait for a box that is gone.
    const restarted = page.waitForEvent("load");
    await settings(page).getByRole("checkbox", { name: "Sync town layout across windows" }).click();
    await restarted;
    const synced = await engine.until<Plan>("/world-plan", (plan) => Boolean(layoutKey(plan)));
    const key = layoutKey(synced)!;
    const saved = synced.keys![key]!;

    // A town this window made on its own: the same key, never synced.
    await page.addInitScript(
      ({ key, value }) => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "1");
        localStorage.removeItem("va.worldplan.revs");
        localStorage.setItem(key, JSON.stringify({ ...value, marker: "this-window" }));
      },
      { key, value: saved.value },
    );
    await open(page);
    const conflict = page.getByText("Another window saved a different town.");
    await expect(conflict).toBeVisible();
    const marker = () =>
      page.evaluate(
        (k) => (JSON.parse(localStorage.getItem(k)!) as { marker?: string }).marker ?? null,
        key,
      );
    const engineMarker = async () =>
      (await engine.json<Plan>("/world-plan")).keys![key]!.value.marker ?? null;
    expect(await marker()).toBe("this-window");
    expect(await engineMarker()).toBeNull();
    return { conflict, marker, engineMarker };
  }

  test("[parity:C18] a synced layout reaches the engine, and Keep this town saves this window's own", async ({
    page,
    engine,
  }) => {
    const { engineMarker } = await differentTown(page, engine);
    await page.getByRole("button", { name: "Keep this town" }).click(LOOKED);
    await expect.poll(engineMarker).toBe("this-window");
  });

  test("[parity:C18] the choice goes away once this town is kept", async ({ page, engine }) => {
    const { conflict } = await differentTown(page, engine);
    await page.getByRole("button", { name: "Keep this town" }).click(LOOKED);
    await expect(conflict).toHaveCount(0);
  });

  test("[parity:C18] Use the other town loads the engine's copy", async ({ page, engine }) => {
    const { conflict, marker, engineMarker } = await differentTown(page, engine);
    const reloaded = page.waitForEvent("load");
    await page.getByRole("button", { name: "Use the other town" }).click(LOOKED);
    await reloaded;
    await expect(conflict).toHaveCount(0);
    await expect.poll(marker).toBeNull();
    expect(await engineMarker()).toBeNull();
  });
});
