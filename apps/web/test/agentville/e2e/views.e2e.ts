/** The Tree and Models views and odd data, on a real engine: legacy tree, models and edge. */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import {
  api,
  claudeId,
  expect,
  IDS,
  openVillage,
  reload,
  row,
  SECRET,
  test,
  upstreamModule,
} from "./fixtures.ts";

const sub = (name: string) => `${claudeId("leadBuilding")}:sub:${name}`;
const item = (page: Page, id: string) => page.locator(`[role="treeitem"][data-agent-id="${id}"]`);
const modelRow = (page: Page, id: string) => page.locator(`tr[data-agent-id="${id}"]`);
const card = (page: Page, label: string) =>
  page
    .getByRole("group", { name: "Models in use" })
    .getByRole("button")
    .filter({ has: page.locator("strong", { hasText: new RegExp(`^${label}$`) }) });

async function openView(page: Page, view: "tree" | "models") {
  await openVillage(page);
  await page.locator(`#view-${view}`).click();
  await expect(page.locator(`#view-${view}`)).toHaveAttribute("aria-pressed", "true");
}

test("Tree draws the engine's hierarchy, folds resting reports and is remembered [parity:D2] [parity:A5]", async ({
  page,
}) => {
  await openView(page, "tree");
  await expect(item(page, claudeId("boss"))).toHaveAttribute("aria-level", "2");
  await expect(item(page, claudeId("leadBuilding"))).toHaveAttribute("aria-level", "3");
  await expect(item(page, sub("worker"))).toHaveAttribute("aria-level", "4");
  await expect(item(page, claudeId("leadDone"))).toHaveCount(0);
  await item(page, claudeId("boss")).getByRole("button", { name: "+1 resting" }).click();
  await expect(item(page, claudeId("leadDone"))).toBeVisible();
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(item(page, claudeId("soloOld"))).toBeVisible();
  await page.getByRole("button", { name: "Collapse to live" }).click();
  await expect(item(page, claudeId("soloOld"))).toHaveCount(0);
  await reload(page);
  await expect(item(page, claudeId("boss"))).toBeVisible();
  await expect(page.locator("#view-tree")).toHaveAttribute("aria-pressed", "true");
});

test("Tree search keeps the chain of command, and right-click opens that agent's menu [parity:D2] [parity:D8]", async ({
  page,
}) => {
  await openView(page, "tree");
  await page.locator("#q").fill("test-engineer");
  await expect(page.getByText("3 shown · 1 match")).toBeVisible();
  await expect(item(page, claudeId("leadBuilding"))).toBeVisible();
  await expect(item(page, claudeId("boss"))).toBeVisible();
  await expect(item(page, claudeId("leadBlocked"))).toHaveCount(0);
  await page.locator("#q").fill("");
  await expect(item(page, claudeId("leadBlocked"))).toBeVisible();
  await item(page, claudeId("boss")).click({ button: "right" });
  await expect(page.locator("dialog[open]").getByRole("heading")).toContainText("Big Boss");
});

/** 8 bosses, 40 leads, 880 workers and 80 solos, mostly resting, shaped like the engine's agents. */
function fleet(template: Record<string, unknown>, now: number) {
  const out: Record<string, unknown>[] = [];
  const add = (id: string, role: string, parentId: string | null, awake: boolean) =>
    out.push({
      ...template,
      id,
      name: id,
      title: "",
      reason: "",
      kind: "job",
      project: "project-a",
      role,
      roleSource: "detected",
      parentId,
      childIds: [],
      bucket: awake ? "building" : "resting",
      live: awake,
      severity: null,
      prompt: null,
      overrides: null,
      hidden: false,
      important: false,
      replacedBy: null,
      prs: [],
      since: now - 120_000,
      lastActivityAt: now - 120_000,
    });
  for (let b = 0; b < 8; b++) {
    add(`boss-${b}`, "boss", null, true);
    for (let l = 0; l < 5; l++) {
      const lead = `boss-${b}-lead-${l}`;
      add(lead, "lead", `boss-${b}`, l === 0);
      for (let w = 0; w < 22; w++) add(`${lead}-w${w}`, "sub", lead, l === 0 && w < 2);
    }
  }
  for (let s = 0; s < 80; s++) add(`solo-${s}`, "solo", null, s < 6);
  return out;
}

test("a fleet of 1,000 opens folded, and expanding it draws only the cards on screen [parity:D2]", async ({
  page,
}) => {
  await page.route("**/api/agentville/agents", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      serverTime: number;
      agents: Record<string, unknown>[];
    };
    body.agents = fleet(body.agents[0]!, body.serverTime);
    await route.fulfill({ response, json: body });
  });
  await openView(page, "tree");
  const count = page.getByText(/ of 1008 shown$/);
  await expect(count).toBeVisible();
  expect(Number((await count.innerText()).split(" ")[0])).toBeLessThan(120);
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(page.getByText("1008 of 1008 shown")).toBeVisible();
  expect(await page.getByRole("treeitem").count()).toBeLessThan(500);
});

test("Models shows each agent's model, configured model, route, context and flags, without secrets [parity:D3] [parity:A13]", async ({
  page,
  engine,
}) => {
  await openView(page, "models");
  for (const label of ["Opus 5\\.5 · 1M", "Sonnet 5\\.5", "Haiku 4\\.5", "GPT-6\\.1 Sol"]) {
    await expect(card(page, label)).toHaveCount(1);
  }
  await expect(card(page, "Opus 5\\.5 · 1M")).toContainText(/\d+ agents.*\d+ live/);
  await expect(card(page, "Opus 5\\.5 · 1M")).toContainText(/% of 24 h tokens/);
  // Columns: agent, harness, model now, configured, route, context, tokens, changed, flags.
  const cell = (id: string, column: number) => modelRow(page, id).locator("td").nth(column);
  await expect(cell(claudeId("boss"), 2)).toHaveText("Opus 5.5");
  await expect(cell(claudeId("boss"), 3)).toContainText("Opus 5 · 1M");
  await expect(cell(claudeId("boss"), 8)).toHaveText("Mismatch");
  await expect(cell(claudeId("leadBuilding"), 3)).toContainText("high");
  await expect(cell(claudeId("leadBuilding"), 5)).toContainText("850k / 1M");
  await expect(cell(claudeId("leadBuilding"), 7)).toContainText("Opus 5 → Opus 5.5");
  await expect(cell(claudeId("leadBuilding"), 8)).toHaveText("Context 85%");
  await expect(cell(claudeId("leadBlocked"), 4)).toHaveText("Pool");
  await expect(cell(claudeId("leadBlocked"), 8)).toHaveText("Still on pool");
  await expect(cell(sub("mate"), 3)).toHaveText("Inherits");
  await expect(cell(sub("worker"), 2)).toHaveText("Sonnet 5.5");
  await expect(cell(`codex:${IDS.codexRunning}`, 4)).toHaveText(/^Codex/);
  await expect(modelRow(page, sub("worker"))).toHaveAttribute("aria-level", "4");
  await expect(modelRow(page, claudeId("leadDone"))).toHaveCount(0);
  await page.getByRole("button", { name: /^Show resting/ }).click();
  await expect(modelRow(page, claudeId("leadDone"))).toBeVisible();

  const { ENV_SECRET } = await upstreamModule<{ ENV_SECRET: string }>(
    "test/fixtures/make-home.mjs",
  );
  const served = await (await api(page).get("/models")).text();
  for (const secret of [ENV_SECRET, SECRET, engine.env.AGENTVILLE_CLAUDE_HOME!]) {
    expect(served).not.toContain(secret);
    expect(await page.content()).not.toContain(secret);
  }
});

test("a model card filters with its chain of command, and a new reply shows without reload [parity:D3]", async ({
  page,
  engine,
}) => {
  await openView(page, "models");
  const sonnet = card(page, "Sonnet 5\\.5");
  await sonnet.click();
  await expect(sonnet).toHaveAttribute("aria-pressed", "true");
  await expect(modelRow(page, claudeId("leadCi"))).toBeVisible();
  await expect(modelRow(page, claudeId("boss"))).toBeVisible();
  await expect(modelRow(page, claudeId("soloTurn"))).toHaveCount(0);
  await sonnet.click();
  await expect(sonnet).toHaveAttribute("aria-pressed", "false");

  const solo = modelRow(page, claudeId("soloTurn"));
  await expect(solo.locator("td").nth(2)).toHaveText("Opus 5.5");
  const reply = {
    type: "assistant",
    timestamp: new Date().toISOString(),
    message: {
      id: "msg_live_1",
      model: "claude-sonnet-5-5",
      stop_reason: "end_turn",
      usage: {
        input_tokens: 5,
        output_tokens: 5,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 1000,
      },
      content: [{ type: "text", text: "ok" }],
    },
  };
  NodeFS.appendFileSync(
    NodePath.join(
      engine.env.AGENTVILLE_CLAUDE_HOME!,
      "projects",
      "-work-demo-app",
      `${IDS.soloTurn}.jsonl`,
    ),
    `${JSON.stringify(reply)}\n`,
  );
  await expect(solo.locator("td").nth(2)).toHaveText("Sonnet 5.5", { timeout: 30_000 });
  await expect(solo.locator("td").nth(7)).toContainText("Opus 5.5 → Sonnet 5.5");
});

test("an agent can be found, renamed and re-roled with the keyboard alone [parity:D13] [parity:A6]", async ({
  page,
}) => {
  await openVillage(page);
  const id = claudeId("soloWaiting");
  await page.keyboard.press("/");
  await page.keyboard.type("research");
  await page.keyboard.press("Enter");
  await expect(row(page, id)).toHaveAttribute("aria-current", "true");
  await row(page, id).focus();
  await page.keyboard.press("Enter");
  // The first action that can run: this agent is already open in another terminal.
  await expect(page.getByRole("menuitem").first()).toBeDisabled();
  await expect(page.locator('[role="menuitem"]:not([aria-disabled="true"])').first()).toBeFocused();
  await page.keyboard.press("e");
  await expect(page.locator('[data-cm="edit"]')).toBeFocused();
  await page.keyboard.press("Enter");
  const form = page.locator("dialog[open] form");
  await expect(form.locator('[name="name"]')).toBeFocused();
  await page.keyboard.type("Keyboard Hero");
  await page.keyboard.press("Tab");
  await page.keyboard.type("lead");
  await expect(form.locator('[name="role"]')).toHaveValue("lead");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await expect(row(page, id)).toContainText("Keyboard Hero");
  const { agents } = (await (await api(page).get("/agents")).json()) as {
    agents: { id: string; overrides: unknown }[];
  };
  expect(agents.find((agent) => agent.id === id)?.overrides).toEqual({
    name: "Keyboard Hero",
    role: "lead",
  });
});

const VIEWS = [
  ["team", "[data-av-row]", "[parity:D1]"],
  ["tree", '[role="treeitem"]', "[parity:D2]"],
  ["models", "tr", "[parity:D3]"],
] as const;
for (const [view, cell, id] of VIEWS) {
  test(`in ${view}, a double click opens the agent under its first click, whatever a poll moves in between ${id}`, async ({
    page,
  }) => {
    test.setTimeout(300_000); // it opens the page once for each gap
    const [db, ci] = [claudeId("leadBlocked"), claudeId("leadCi")];
    let gone = "";
    await page.route("**/api/agentville/agents", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { agents: Array<{ id: string }> };
      body.agents = body.agents.filter((agent) => agent.id !== gone);
      await route.fulfill({ response, json: body });
    });
    await page.addInitScript(
      ([mode, boss]) => {
        localStorage.clear();
        localStorage.setItem("va.panel", '"docked"');
        localStorage.setItem("va.view", JSON.stringify({ docked: mode, full: mode }));
        localStorage.setItem("va.teamOpen", JSON.stringify([boss]));
      },
      [view, claudeId("boss")] as const,
    );
    await page.setViewportSize({ width: 1440, height: 1400 });
    const place = (agent: string) =>
      page.locator(`[data-av-panel] ${cell}[data-agent-id="${agent}"]`);
    const spot = async (agent: string) => {
      await place(agent).hover({ position: { x: 90, y: 10 } }); // waits until it no longer moves
      const box = (await place(agent).boundingBox())!;
      return { x: box.x + 90, y: box.y + 10 };
    };
    for (const gap of [0, 40, 80, 120, 160, 220, 300, 400]) {
      gone = "";
      await openVillage(page);
      const [above, target] = (await spot(db)).y < (await spot(ci)).y ? [db, ci] : [ci, db];
      const at = await spot(target);
      await page.mouse.down();
      await page.mouse.up();
      gone = above;
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // polls at once
      await expect(place(above)).toHaveCount(0);
      await page.waitForTimeout(gap);
      const under = await page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest("[data-agent-id]")
            ?.getAttribute("data-agent-id"),
        at,
      );
      expect(under).not.toBe(target);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      const terminal = page.getByRole("region", { name: /^Terminal: / });
      await expect(terminal, `${gap} ms apart`).toHaveAccessibleName(
        `Terminal: ${target === db ? "DB Lead" : "CI Lead"}`,
      );
      await expect(place(target)).toHaveAttribute(
        view === "team" ? "aria-current" : "aria-selected",
        "true",
      );
    }
  });
}

test.describe("odd names and a Codex spawn edge", () => {
  test.use({ engineHome: "edge" });
  // `prepareEdgeHome` numbers its sessions in the order of its names; `denied` comes last.
  const edge = (i: number) => `claude-code:f000000${i}-0000-4000-8000-000000000000`;
  const [long, unbroken, rtl, cjk, dup, denied] = [0, 1, 2, 3, 4, 5].map(edge) as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const names = () =>
    upstreamModule<{ EDGE: { long: string; rtl: string; cjk: string } }>("e2e/helpers.mjs");

  test("long, right-to-left, CJK and duplicate names stay inside their rows and menu [parity:D15] [parity:D1]", async ({
    page,
  }) => {
    const { EDGE } = await names();
    await openVillage(page);
    for (const id of [long, unbroken, rtl, cjk, dup]) await expect(row(page, id)).toBeVisible();
    await expect(row(page, rtl)).toContainText(EDGE.rtl);
    await expect(row(page, cjk)).toContainText(EDGE.cjk);
    await expect(row(page, denied)).toHaveCount(0);
    // Same name twice: each carries its id; a resting namesake stamps nothing on the live one.
    await expect(row(page, dup)).toContainText("f0000004");
    await expect(row(page, claudeId("soloTurn"))).toContainText(IDS.soloTurn!.slice(0, 8));
    await expect(row(page, claudeId("soloError"))).not.toContainText(IDS.soloError!.slice(0, 8));
    for (const viewport of [
      { width: 1280, height: 720 },
      { width: 2560, height: 1440 },
      { width: 720, height: 450 },
    ]) {
      await page.setViewportSize(viewport);
      await expect(page.locator("#q")).toBeVisible();
      await expect(page.locator('[data-av-counter="stalled"]')).toBeVisible();
      await expect
        .poll(() =>
          page.locator("[data-av-row]").evaluateAll((rows) => ({
            rows: rows.filter((el) => el.scrollWidth > el.clientWidth + 1).length,
            page: document.documentElement.scrollWidth > innerWidth,
          })),
        )
        .toEqual({ rows: 0, page: false });
    }
    await row(page, unbroken).click({ button: "right" });
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const box = (await dialog.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(720.5);
  });

  test("names are cut with an ellipsis, and a spawned Codex thread nests under its parent [parity:A2] [parity:A5]", async ({
    page,
  }) => {
    const { EDGE } = await names();
    await openVillage(page);
    const { agents } = (await (await api(page).get("/agents")).json()) as {
      agents: {
        id: string;
        name: string;
        title: string;
        role: string;
        parentId: string | null;
      }[];
    };
    const found = agents.find((agent) => agent.id === long)!;
    for (const text of [found.name, found.title]) {
      if (text.length < EDGE.long.length) expect(text).toMatch(/…$/);
    }
    expect(agents.filter((a) => a.name.length > 200 || a.title.length > 200)).toEqual([]);
    const child = `codex:${IDS.codexTurn}`;
    expect(agents.find((agent) => agent.id === child)).toMatchObject({
      parentId: `codex:${IDS.codexRunning}`,
      role: "sub",
    });
    await page.locator("#view-tree").click();
    await page.getByRole("button", { name: "Expand all" }).click();
    const level = async (id: string) => Number(await item(page, id).getAttribute("aria-level"));
    await expect(item(page, child)).toBeVisible();
    expect(await level(child)).toBe((await level(`codex:${IDS.codexRunning}`)) + 1);
  });
});
