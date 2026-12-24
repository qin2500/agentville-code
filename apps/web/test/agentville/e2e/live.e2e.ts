/** Overrides, privacy, live updates, restarts and scale, on a real engine: legacy live. */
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

type Env = Record<string, string>;
const makeHome = async (dir: string) => {
  const fixtures = await upstreamModule<{ makeHome: (dir: string) => Env }>(
    "test/fixtures/make-home.mjs",
  );
  return fixtures.makeHome(dir);
};
const saved = (dataDir: string) => () => {
  const file = NodePath.join(dataDir, "overrides.json");
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : "";
};
const patch = (page: Page, id: string, changes: Record<string, unknown>) =>
  api(page).patch(`/overrides/${encodeURIComponent(id)}`, changes);

async function edit(page: Page, id: string) {
  await row(page, id).click({ button: "right" });
  await page.locator('[data-cm="edit"]').click();
  const form = page.locator("dialog[open] form");
  await expect(form).toBeVisible();
  return form;
}

test("rename, role and hide are made in the page, kept by the engine and undone by Unhide [parity:A6] [parity:D11]", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  const id = claudeId("soloTurn");
  const form = await edit(page, id);
  await form.locator('[name="name"]').fill("Renamed Solo");
  await form.locator('[name="role"]').selectOption("lead");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(row(page, id)).toContainText("Renamed Solo");
  await expect.poll(saved(engine.dataDir)).toContain("Renamed Solo");
  await reload(page);
  await expect(row(page, id)).toContainText("Renamed Solo");
  await expect(row(page, id)).toHaveAttribute("data-role", "lead");
  await expect(row(page, id).locator("[data-av-override-dot]")).toHaveCount(1);

  await row(page, id).click({ button: "right" });
  await page.locator('[data-cm="hide"]').click();
  await expect(row(page, id)).toHaveCount(0);
  await expect.poll(saved(engine.dataDir)).toContain('"hidden": true');
  await expect(page.locator("#btn-hidden")).toContainText("1 hidden");
  await page.locator("#btn-hidden").click();
  await page.getByRole("button", { name: "Unhide Renamed Solo" }).click();
  await expect(row(page, id)).toBeVisible();
  await expect.poll(saved(engine.dataDir)).toContain('"hidden": false');
});

test("an agent can be moved under a lead and forced to the top level [parity:A6]", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  const id = claudeId("soloWaiting");
  const lead = claudeId("leadCi");
  let form = await edit(page, id);
  await form.locator('[name="parent"]').selectOption(lead);
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(saved(engine.dataDir)).toContain(lead);
  await page.locator("#btn-full").click();
  await page.locator('[data-act="expandall"]').click();
  // The lead can only be unfolded once its new report has reached the page.
  await expect(page.locator(`[data-act="chev"][data-id="${lead}"]`)).toBeVisible();
  await page.locator('[data-act="expandall"]').click();
  const under = page.locator(`li:has(> [data-av-tw] [data-id="${lead}"]) [data-id="${id}"]`);
  await expect(under).toHaveCount(1);

  form = await edit(page, id);
  await form.locator('[name="parent"]').selectOption({ label: "None" });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(under).toHaveCount(0);
  await expect(page.locator(`[data-av-sec="solo"] [data-id="${id}"]`)).toBeVisible();
  await expect.poll(saved(engine.dataDir)).toContain('"parentId": ""');
});

test("an override name is rendered as text, never as HTML [parity:A6] [parity:J3]", async ({
  page,
}) => {
  await openVillage(page);
  const id = claudeId("soloTurn");
  const name = '<img src=x onerror="window.__xss=1">';
  expect((await patch(page, id, { name })).status()).toBe(200);
  await expect(row(page, id)).toContainText(name);
  await row(page, id).click({ button: "right" });
  await expect(page.locator("dialog[open]").getByRole("heading")).toContainText(name);
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { __xss?: number }).__xss)).toBeUndefined();
});

test("no transcript text, tool command or secret reaches the API or the page [parity:A13]", async ({
  page,
}) => {
  await openVillage(page);
  const listed = await (await api(page).get("/agents")).text();
  for (const hidden of [SECRET, "ANTHROPIC_API_KEY", "npm test"]) {
    expect(listed).not.toContain(hidden);
  }
  await row(page, claudeId("leadBuilding")).click({ button: "right" });
  await expect(page.locator("dialog[open]")).toContainText("API Lead");
  const html = await page.content();
  expect(html).not.toContain(SECRET);
  expect(html).not.toContain("ANTHROPIC_API_KEY");
});

test("a write from another origin, without one, or badly formed changes nothing [parity:J3]", async ({
  page,
}) => {
  await openVillage(page);
  const id = claudeId("soloTurn");
  const url = `/api/agentville/overrides/${encodeURIComponent(id)}`;
  const own = `http://127.0.0.1:${process.env.AVC_E2E_WEB_PORT}`;
  const write = async (headers: Record<string, string>, data: unknown = { name: "pwned" }) =>
    (await page.request.patch(url, { headers, data })).status();
  expect(await write({ origin: "http://evil.example" })).toBe(403);
  expect(await write({ origin: own.replace("127.0.0.1", "localhost") })).toBe(403);
  expect(await write({})).toBe(403);
  expect(await write({ origin: own, "content-type": "text/plain" }, '{"name":"pwned"}')).toBe(415);
  expect(await write({ origin: own }, { role: "king" })).toBe(400);
  const { agents } = (await (await api(page).get("/agents")).json()) as {
    agents: { id: string; name: string; overrides: unknown }[];
  };
  expect(agents.find((agent) => agent.id === id)?.overrides).toBeNull();
  expect(agents.map((agent) => agent.name)).not.toContain("pwned");
});

test("garbage files in the homes neither warn nor invent agents [parity:A1] [parity:A2]", async ({
  page,
}) => {
  await openVillage(page);
  const body = (await (await api(page).get("/agents")).json()) as {
    warnings: string[];
    agents: { id: string; name: string }[];
  };
  expect(body.warnings).toEqual([]);
  expect(body.agents.filter((a) => /bbbbbbbb|cccccccc|dddddddd/.test(a.id))).toEqual([]);
  expect(body.agents.filter((a) => a.name === "Untitled")).toEqual([]);
  await expect(page.locator("#btn-warnings")).toHaveCount(0);
});

test("agents change bucket, appear and disappear live without taking focus [parity:D14] [parity:D12]", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  const codex = `codex:${IDS.codexRunning}`;
  await expect(row(page, codex)).toHaveAttribute("data-bucket", "building");
  await row(page, claudeId("leadCi")).focus();
  const project = NodePath.join(engine.env.AGENTVILLE_CLAUDE_HOME!, "projects", "-work-demo-app");
  const day = NodePath.join(engine.env.AGENTVILLE_CODEX_HOME!, "sessions", "2026", "10", "21");
  const rollout = NodeFS.readdirSync(day).find((file) => file.includes(IDS.codexRunning!))!;
  const timestamp = new Date().toISOString();
  NodeFS.appendFileSync(
    NodePath.join(day, rollout),
    `${JSON.stringify({ type: "event_msg", timestamp, payload: { type: "task_complete" } })}\n`,
  );
  const sessionId = "fffffff1-0000-4000-8000-000000000000";
  const records = [
    {
      type: "user",
      sessionId,
      cwd: "/work/demo-app",
      uuid: "u",
      timestamp,
      message: { role: "user", content: "Brand new agent" },
    },
    {
      type: "assistant",
      timestamp,
      message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "c", name: "Read" }] },
    },
  ];
  NodeFS.writeFileSync(
    NodePath.join(project, `${sessionId}.jsonl`),
    records.map((record) => `${JSON.stringify(record)}\n`).join(""),
  );
  NodeFS.rmSync(NodePath.join(project, `${IDS.soloError}.jsonl`));

  await expect(row(page, codex)).toHaveAttribute("data-bucket", "stalled", { timeout: 30_000 });
  await expect(row(page, `claude-code:${sessionId}`)).toContainText("Brand new agent");
  await expect(row(page, claudeId("soloError"))).toHaveCount(0);
  await expect(row(page, claudeId("leadCi"))).toBeFocused();
});

test("an engine stop shows Offline, and its restart recovers with overrides kept [parity:D14]", async ({
  page,
  engine,
}) => {
  test.setTimeout(240_000);
  await openVillage(page);
  const id = claudeId("leadCi");
  expect((await patch(page, id, { name: "Persisted Name" })).status()).toBe(200);
  await expect(row(page, id)).toContainText("Persisted Name");
  await engine.stop();
  await expect(page.locator("#conn")).toHaveText("Offline", { timeout: 30_000 });
  await expect(page.locator("#banner")).toContainText("Can't reach the Agentville engine");
  await expect(row(page, id)).toContainText("Persisted Name");
  await engine.start();
  // The poll backs off up to a minute while the engine is away.
  await expect(page.locator("#conn")).toHaveText("Live", { timeout: 90_000 });
  await expect(page.locator("#banner")).toHaveCount(0);
  await expect(row(page, id)).toContainText("Persisted Name");
});

test.describe("homes with no sessions", () => {
  test.use({
    engineHome: {
      make: (dir: string) => ({
        AGENTVILLE_CLAUDE_HOME: NodePath.join(dir, "claude"),
        AGENTVILLE_CODEX_HOME: NodePath.join(dir, "no-codex"),
      }),
    },
  });

  test("an empty setup explains where it looked and what it found [parity:D14]", async ({
    page,
  }) => {
    await page.goto("/village");
    const list = page.locator("#list");
    await expect(list).toContainText("No agents found yet.", { timeout: 90_000 });
    await expect(list).toContainText("Agentville reads Claude Code sessions from ~/.claude");
    await expect(list.getByRole("listitem").filter({ hasText: "Claude Code:" })).toContainText(
      ": found, no sessions yet",
    );
    await expect(list.getByRole("listitem").filter({ hasText: "Codex:" })).toContainText(
      ": not found",
    );
    await expect(page.locator('[data-av-counter="stalled"]')).toHaveAttribute(
      "data-active",
      "false",
    );
  });
});

test.describe("Codex alone", () => {
  test.use({
    engineHome: {
      make: async (dir: string) => ({
        ...(await makeHome(dir)),
        AGENTVILLE_CLAUDE_HOME: NodePath.join(dir, "no-sessions"),
      }),
    },
  });

  test("one harness on its own lists its agents [parity:A2]", async ({ page }) => {
    await openVillage(page);
    await expect(page.locator("[data-av-row]")).toHaveCount(2);
    await expect(row(page, `codex:${IDS.codexRunning}`)).toBeVisible();
    await expect(row(page, `codex:${IDS.codexTurn}`)).toBeVisible();
  });
});

test.describe("on a phone-width screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("nothing overflows sideways and rows are tall enough to tap [parity:D15]", async ({
    page,
  }) => {
    await openVillage(page);
    const target = row(page, claudeId("leadBlocked"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    for (const box of [page.locator("#list"), page.locator("#counters")]) {
      expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await target.click();
    await expect(target).toHaveAttribute("aria-current", "true");
    await page.locator("#btn-collapse").click();
    await expect(page.locator('canvas[aria-label^="Village"]')).toBeVisible();
  });
});

test.describe("a big fleet", () => {
  test.use({ engineHome: "big" });

  test("over 150 agents are all listed and the list scrolls to the last [parity:D1]", async ({
    page,
  }) => {
    await openVillage(page);
    const rows = page.locator("[data-av-row]");
    await expect.poll(() => rows.count(), { timeout: 60_000 }).toBeGreaterThan(150);
    const list = page.locator("#list");
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await expect(rows.last()).not.toBeInViewport();
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows.last()).toBeInViewport();
  });
});
