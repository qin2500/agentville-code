/** The Team panel on a real engine: legacy core, team-docked, order, important, prompt, classify. */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Locator, Page } from "playwright/test";

import {
  api,
  claudeId,
  EXPECTED,
  expect,
  IDS,
  openVillage,
  reload,
  row,
  test,
  upstreamModule,
} from "./fixtures.ts";

type Listed = { id: string; bucket: string; reason: string; severity: string | null };

const sub = (name: string) => `${claudeId("leadBuilding")}:sub:${name}`;
const caret = (page: Page, id: string) => page.locator(`[data-act="chev"][data-id="${id}"]`);
const unfiltered = (page: Page) => page.locator("[data-av-row]:not([data-ctx])");
const solos = (page: Page) => page.locator('[data-av-sec="solo"] [data-av-row]');
const idsOf = (rows: Locator) =>
  rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-id")));
const panel = (page: Page) => page.locator("#panel");
const pressed = (page: Page, view: string) =>
  expect(page.locator(`#view-${view}`)).toHaveAttribute("aria-pressed", "true");

async function dock(page: Page) {
  await page.locator("#btn-full").click();
  await expect(panel(page)).toHaveAttribute("data-av-panel", "docked");
}

async function patch(page: Page, id: string, changes: Record<string, unknown>) {
  const response = await api(page).patch(`/overrides/${encodeURIComponent(id)}`, changes);
  expect(response.status()).toBe(200);
}

const agentsOf = async (page: Page) =>
  (await (await api(page).get("/agents")).json()) as {
    agents: Listed[];
    counts: Record<string, number>;
  };

test("every fixture agent has its bucket, role and reason, and roles differ by shape and name [parity:A3] [parity:A5] [parity:D15]", async ({
  page,
}) => {
  await openVillage(page);
  await dock(page);
  await page.locator('[data-act="expandall"]').click();
  await page.locator(`[data-act="more"][data-id="${claudeId("boss")}"]`).click();
  await caret(page, "__solo").click();
  for (const [id, want] of Object.entries(EXPECTED)) {
    await expect(row(page, id), id).toHaveAttribute("data-bucket", want.bucket);
    await expect(row(page, id), id).toHaveAttribute("data-role", want.role);
    if (want.reason) await expect(row(page, id), id).toContainText(want.reason);
  }
  const glyph = (id: string) => row(page, id).locator('[data-av-px="role"] path').getAttribute("d");
  const shapes = await Promise.all(
    [claudeId("boss"), claudeId("leadBlocked"), sub("worker"), claudeId("soloTurn")].map(glyph),
  );
  expect(new Set(shapes).size).toBe(4);
  await expect(row(page, claudeId("boss"))).toHaveAccessibleName(
    /^Big Boss\b.*, Boss, Waiting for /,
  );
  await expect(row(page, sub("worker"))).toHaveAccessibleName(/Subagent.*under API Lead/);
});

test("the top bar counts, window title and tab dot match the engine, and the error pill filters [parity:D10] [parity:E3] [parity:A12]", async ({
  page,
}) => {
  await openVillage(page);
  const { counts, agents } = await agentsOf(page);
  for (const bucket of ["stalled", "waiting", "building"]) {
    await expect(page.locator(`[data-av-counter="${bucket}"] b`)).toHaveText(
      String(counts[bucket]),
    );
  }
  const prefix = counts.prompts ? `${counts.prompts} to click` : `${counts.stalled}`;
  await expect(page).toHaveTitle(new RegExp(`^\\(${prefix}\\) `));
  await expect(page.locator("link[data-agentville-dot]")).toHaveAttribute(
    "data-agentville-dot",
    counts.prompts ? "prompt" : "error",
  );
  const errorIds = agents.filter((a) => a.severity === "error").map((a) => a.id);
  expect(errorIds).toContain(claudeId("soloError"));
  const pill = page.locator('[data-av-counter="error"]');
  await expect(pill).toHaveAccessibleName(/included in Stalled$/);
  await pill.click();
  await expect(unfiltered(page)).toHaveCount(errorIds.length);
  await expect(page.locator("#fchips")).toContainText("Errors only");
});

test("docked Team starts folded under Crowns; carets open a level and survive a reload [parity:D1]", async ({
  page,
}) => {
  await openVillage(page);
  await dock(page);
  const boss = claudeId("boss");
  const lead = claudeId("leadBuilding");
  await expect(page.locator(`[data-av-sec="crowns"] [data-id="${boss}"]`).first()).toBeVisible();
  await expect(solos(page).and(row(page, claudeId("soloTurn")))).toHaveCount(1);
  const top = async (section: string) =>
    (await page.locator(`[data-av-sec="${section}"]`).boundingBox())!.y;
  expect(await top("crowns")).toBeLessThan(await top("solo"));
  await expect(row(page, lead)).toHaveCount(0);
  await expect(caret(page, boss)).toHaveAttribute("aria-expanded", "false");
  await expect(row(page, boss).locator("[data-av-tsum]")).toContainText("6 reports");
  await expect(row(page, boss).locator('[data-av-tt="stalled"] [data-av-num]')).toHaveText("1");

  await caret(page, boss).click();
  await expect(row(page, lead)).toBeVisible();
  await expect(row(page, sub("worker"))).toHaveCount(0);
  await expect(page.locator(`[data-act="more"][data-id="${boss}"]`)).toHaveText("+ 1 resting");
  await caret(page, lead).click();
  await expect(row(page, sub("worker"))).toBeVisible();
  await expect(row(page, sub("mate"))).toBeVisible();
  // A lead with reports must not look nested under its sibling.
  const x = async (id: string) =>
    Math.round((await row(page, id).locator('[data-av-px="role"]').boundingBox())!.x);
  expect(await x(lead)).toBe(await x(claudeId("leadBlocked")));

  await reload(page);
  await expect(row(page, sub("worker"))).toBeVisible();
  await page.locator('[data-act="collapseall"]').click();
  await expect(row(page, lead)).toHaveCount(0);

  // Search reveals a folded match without saving it as opened.
  await page.locator("#q").fill("test-engineer");
  await expect(row(page, sub("worker"))).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("va.teamOpen"))).toBe("[]");
  await page.locator("#q").fill("");
  await expect(row(page, sub("worker"))).toHaveCount(0);
  await page.locator('[data-act="expandall"]').click();
  await expect(row(page, sub("worker"))).toBeVisible();
});

test("opens full on Team the first time; panel mode and view per mode stick across reload [parity:D4]", async ({
  page,
}) => {
  await openVillage(page);
  await expect(panel(page)).toHaveAttribute("data-av-panel", "full");
  await pressed(page, "team");
  const body = page.locator("body");
  await body.press("\\");
  await body.press("\\");
  await expect(panel(page)).toHaveAttribute("data-av-panel", "collapsed");
  await page.locator("#btn-expand").click();
  await expect(panel(page)).toHaveAttribute("data-av-panel", "docked");
  await reload(page);
  await expect(panel(page)).toHaveAttribute("data-av-panel", "docked");
  await body.press("f");
  await expect(panel(page)).toHaveAttribute("data-av-panel", "full");
  await body.press("v");
  await pressed(page, "tree");
  await body.press("v");
  await pressed(page, "models");
  await reload(page);
  await expect(panel(page)).toHaveAttribute("data-av-panel", "full");
  await pressed(page, "models");
  await body.press("Escape");
  await expect(panel(page)).toHaveAttribute("data-av-panel", "docked");
  await pressed(page, "team");
});

test("search and filters narrow the list while counts stay global [parity:D8] [parity:D9]", async ({
  page,
}) => {
  await openVillage(page);
  const stalled = await page.locator('[data-av-counter="stalled"] b').innerText();
  const search = page.locator("#q");
  await page.locator("body").press("/");
  await expect(search).toBeFocused();
  await page.keyboard.type("ci lead");
  await expect(unfiltered(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(row(page, claudeId("leadCi"))).toHaveAttribute("aria-current", "true");
  await search.fill("docs");
  await expect(row(page, claudeId("leadDone"))).toBeVisible();
  await search.fill("zzz-nothing");
  await expect(page.locator("#list")).toContainText("No agents match");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(search).not.toBeFocused();

  await page.locator("#btn-filters").click();
  await page.locator('#pop-filters input[data-f="harness"][value="codex"]').check();
  await page.keyboard.press("Escape");
  await expect(unfiltered(page)).toHaveCount(2);
  await expect(page.locator("#btn-filters")).toContainText("Filters · 1");
  await expect(page.locator('[data-av-counter="stalled"] b')).toHaveText(stalled);
  await page.locator("[data-av-fchip]").click();
  await expect(row(page, claudeId("soloTurn"))).toBeVisible();
});

test("J and K walk the stalled rows and Enter twice opens the agent menu [parity:D13] [parity:D5]", async ({
  page,
}) => {
  await openVillage(page);
  const stalled = page.locator('[data-av-row][data-bucket="stalled"]');
  await page.locator("body").press("j");
  await expect(stalled.first()).toBeFocused();
  await expect(stalled.first()).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("j");
  await expect(stalled.nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await expect(stalled.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("the agent menu names the agent and copies its attach command; a subagent has none [parity:B7] [parity:D5]", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openVillage(page);
  await row(page, claudeId("leadBlocked")).click({ button: "right" });
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading")).toContainText("DB Lead");
  await expect(dialog).toContainText("Needs your input");
  const copy = dialog.locator('[data-cm="copy-command"]');
  await expect(copy).toHaveText("Copy attach command");
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(`claude attach ${IDS.leadBlocked!.slice(0, 8)}`);
  await dock(page);
  await page.locator('[data-act="expandall"]').click();
  await row(page, sub("worker")).click({ button: "right" });
  await expect(dialog.locator('[data-cm="copy-id"]')).toBeVisible();
  await expect(dialog.locator('[data-cm="copy-command"]')).toHaveCount(0);
});

test("a hash change on an open tab selects and reveals a resting agent [parity:D13]", async ({
  page,
}) => {
  await openVillage(page);
  await dock(page);
  const id = claudeId("soloOld");
  await expect(row(page, id)).toHaveCount(0);
  await page.evaluate((hash) => (location.hash = hash), `agent=${encodeURIComponent(id)}`);
  await expect(row(page, id)).toBeVisible();
  await expect(row(page, id)).toHaveAttribute("aria-current", "true");
});

test("a click on a villager selects its row, and a click on a row selects its villager [parity:C4]", async ({
  page,
}) => {
  await openVillage(page);
  await dock(page);
  const canvas = page.locator('canvas[aria-label^="Village"]');
  const describe = () =>
    canvas.evaluate((el) =>
      (
        el as unknown as {
          describe: () => {
            selected: string | null;
            agents: { id: string; rect: { x: number; y: number; w: number; h: number } | null }[];
          };
        }
      ).describe(),
    );
  await row(page, claudeId("soloTurn")).click();
  await expect.poll(async () => (await describe()).selected).toBe(claudeId("soloTurn"));

  await caret(page, claudeId("boss")).click();
  const target = claudeId("leadBlocked");
  // Villagers walk and the camera pans, so read the place again on every try.
  await expect(async () => {
    const { rect } = (await describe()).agents.find((agent) => agent.id === target)!;
    const bounds = (await canvas.boundingBox())!;
    await page.mouse.click(bounds.x + rect!.x + rect!.w / 2, bounds.y + rect!.y + rect!.h / 2);
    await expect(row(page, target)).toHaveAttribute("aria-current", "true", { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
});

test("rows stay put when agents get busier or change status, and newcomers append [parity:D12]", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await dock(page);
  await page.mouse.move(1200, 500);
  const before = await idsOf(solos(page));
  expect(before.length).toBeGreaterThan(1);
  const claude = engine.env.AGENTVILLE_CLAUDE_HOME!;
  const project = NodePath.join(claude, "projects", "-work-demo-app");
  const timestamp = new Date().toISOString();
  const reading = {
    type: "assistant",
    timestamp,
    message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "z1", name: "Read" }] },
  };
  NodeFS.appendFileSync(
    NodePath.join(project, `${IDS.soloWaiting}.jsonl`),
    `${JSON.stringify(reading)}\n`,
  );
  const sessionId = "fffffff2-0000-4000-8000-000000000000";
  const asked = {
    type: "user",
    sessionId,
    cwd: "/work/demo-app",
    uuid: "u",
    timestamp,
    message: { role: "user", content: "Newcomer" },
  };
  NodeFS.writeFileSync(
    NodePath.join(project, `${sessionId}.jsonl`),
    `${JSON.stringify(asked)}\n${JSON.stringify(reading)}\n`,
  );
  NodeFS.writeFileSync(
    NodePath.join(claude, "sessions", `${sessionId.slice(0, 8)}.json`),
    JSON.stringify({ pid: 1, sessionId, kind: "bg" }),
  );
  const newcomer = `claude-code:${sessionId}`;
  await expect(row(page, newcomer)).toBeVisible();
  await expect.poll(() => idsOf(solos(page))).toEqual([...before, newcomer]);

  const day = NodePath.join(engine.env.AGENTVILLE_CODEX_HOME!, "sessions", "2026", "10", "21");
  const rollout = NodeFS.readdirSync(day).find((file) => file.includes(IDS.codexRunning!))!;
  NodeFS.appendFileSync(
    NodePath.join(day, rollout),
    `${JSON.stringify({ type: "event_msg", timestamp, payload: { type: "task_complete" } })}\n`,
  );
  await expect(row(page, `codex:${IDS.codexRunning}`)).toHaveAttribute("data-bucket", "stalled");
  expect(await idsOf(solos(page))).toEqual([...before, newcomer]);
});

test("Important agents keep a row under folded parents until unmarked or hidden [parity:D6] [parity:A8]", async ({
  page,
}) => {
  await openVillage(page);
  await dock(page);
  const done = claudeId("leadDone");
  const old = claudeId("soloOld");
  await expect(row(page, done)).toHaveCount(0);
  await patch(page, done, { important: true });
  await patch(page, old, { important: true });
  await expect(caret(page, claudeId("boss"))).toHaveAttribute("aria-expanded", "false");
  for (const id of [done, old]) {
    await expect(row(page, id)).toContainText("Stopped");
    await expect(row(page, id).getByLabel("Important")).toBeVisible();
  }
  await page.locator("#view-tree").click();
  await expect(page.locator(`[role="treeitem"][data-agent-id="${done}"]`)).toBeVisible();
  await page.locator("#view-team").click();

  await row(page, done).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unmark important" }).click();
  await expect(row(page, done)).toHaveCount(0);
  await patch(page, old, { hidden: true });
  await expect(row(page, old)).toHaveCount(0);
});

test.describe("a permission prompt", () => {
  test.use({
    engineHome: {
      make: async (dir: string) => {
        const { makeHome } = await upstreamModule<{
          makeHome: (dir: string) => Record<string, string>;
        }>("test/fixtures/make-home.mjs");
        const env = makeHome(dir);
        const sessionId = IDS.soloTurn!;
        NodeFS.writeFileSync(
          NodePath.join(env.AGENTVILLE_CLAUDE_HOME!, "sessions", `${sessionId.slice(0, 8)}.json`),
          JSON.stringify({
            pid: 1,
            sessionId,
            kind: "bg",
            status: "waiting",
            waitingFor: "permission prompt",
          }),
        );
        return env;
      },
    },
  });

  test('shows as "Needs a click" in the counter, title and row, and the counter filters [parity:A4] [parity:D10]', async ({
    page,
  }) => {
    await openVillage(page);
    const chip = page.locator('[data-av-counter="prompt"]');
    await expect(chip).toHaveText(/1\s*Needs a click/);
    await expect(page).toHaveTitle(/^\(1 to click\) /);
    const asking = row(page, claudeId("soloTurn"));
    await expect(asking).toHaveAttribute("data-severity", "prompt");
    await expect(asking).toContainText("Needs a click: permission prompt");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(unfiltered(page)).toHaveCount(1);
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await expect(row(page, claudeId("soloError"))).toBeVisible();
  });
});

const TOOL_INPUT: Record<string, object> = {
  AskUserQuestion: { questions: [] },
  ExitPlanMode: { plan: "x" },
  Bash: { command: "make" },
  Agent: { prompt: "x" },
  TaskOutput: { task_id: "b1", block: true },
};
const MIN = 60_000;
const DEAD = 2 ** 22 - 7;
type Step = "user" | "said" | "interrupted" | "apiError" | "result" | { tool: string };
/** Label, transcript steps, registry entry, age in minutes, then bucket (`!` = not) and reason. */
type Case = [
  string,
  Step[],
  { pid: number; status?: string | null } | null,
  number,
  string,
  string?,
];
const bash: Step[] = ["user", { tool: "Bash" }];
const alive = { pid: 1 };
const dead = { pid: DEAD };
// oxfmt-ignore
const CLAUDE: Case[] = [
  ["turn finished 2 h ago", ["user", "said"], alive, 120, "stalled"],
  ["question pending", ["user", { tool: "AskUserQuestion" }], alive, 10, "stalled", "Needs a click: pick an option"],
  ["plan pending", ["user", { tool: "ExitPlanMode" }], alive, 10, "stalled", "Needs a click: approve the plan"],
  ["idle with Bash pending 45 min", bash, alive, 45, "stalled", "Needs a click: permission prompt"],
  ["interrupted by user", ["user", "interrupted"], alive, 5, "stalled"],
  ["crashed mid tool call", bash, dead, 5, "stalled", "Stopped unexpectedly"],
  ["crashed after a tool result", ["user", { tool: "Read" }, "result"], dead, 5, "stalled", "Stopped unexpectedly"],
  ["crashed after the prompt", ["user"], null, 5, "stalled", "Stopped unexpectedly"],
  ["API error, process gone", ["user", "apiError"], dead, 5, "stalled", "API error"],
  ["busy with a long command", bash, { pid: 1, status: "busy" }, 45, "building"],
  ["registry waiting", ["user", "said"], { pid: 1, status: "waiting" }, 2, "stalled", "Needs your input"],
  ["foreground subagent pending", ["user", { tool: "Agent" }], alive, 5, "waiting"],
  ["blocking TaskOutput pending", ["user", { tool: "TaskOutput" }], alive, 5, "waiting"],
  ["unknown status, Bash pending 45 min", bash, { pid: 1, status: "shell" }, 45, "stalled"],
  ["no status, Bash pending 5 min", bash, { pid: 1, status: null }, 5, "building"],
  ["dead pid still says busy", bash, { pid: DEAD, status: "busy" }, 5, "stalled", "Stopped unexpectedly"],
  ["exited after a finished turn", ["user", "said"], dead, 5, "resting"],
];
const CODEX: [string, string[], number, string, string?][] = [
  ["Codex turn open 40 min", ["task_started"], 40, "!resting"],
  ["Codex finished 1 h ago", ["task_started", "task_complete"], 60, "stalled"],
  ["Codex finished 7 h ago", ["task_started", "task_complete"], 420, "resting"],
  ["Codex error", ["task_started", "error"], 10, "stalled", "Hit an error"],
];
const claudeCase = (i: number) => `c${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`;
const codexCase = (i: number) => `d${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`;

async function matrixHome(dir: string) {
  const { makeHome } = await upstreamModule<{
    makeHome: (dir: string) => Record<string, string>;
  }>("test/fixtures/make-home.mjs");
  const env = makeHome(dir);
  const now = Date.now();
  const at = (ago: number) => new Date(now - ago).toISOString();
  const lines = (records: unknown[]) => records.map((r) => `${JSON.stringify(r)}\n`).join("");
  const write = (file: string, records: unknown[], ago: number) => {
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, lines(records));
    NodeFS.utimesSync(file, new Date(now - ago), new Date(now - ago));
  };
  const claude = env.AGENTVILLE_CLAUDE_HOME!;
  CLAUDE.forEach(([, steps, registry, minutes], i) => {
    const sessionId = claudeCase(i);
    let tool = "";
    const records = steps.map((step, index) => {
      const ago = minutes * MIN + (steps.length - 1 - index) * 1000;
      const timestamp = at(ago);
      const user = (content: unknown) => ({
        type: "user",
        timestamp,
        sessionId,
        cwd: "/work/matrix",
        uuid: `${sessionId}-${index}`,
        message: { role: "user", content },
      });
      if (step === "user") return user("Do the thing");
      if (step === "interrupted") return user("[Request interrupted by user]");
      if (step === "result")
        return user([{ type: "tool_result", tool_use_id: tool, content: "ok" }]);
      if (step === "apiError") return { type: "system", subtype: "api_error", timestamp };
      if (step === "said")
        return {
          type: "assistant",
          timestamp,
          message: { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] },
        };
      tool = `t-${step.tool}`;
      const input = TOOL_INPUT[step.tool] ?? {};
      return {
        type: "assistant",
        timestamp,
        message: {
          stop_reason: "tool_use",
          content: [{ type: "tool_use", id: tool, name: step.tool, input }],
        },
      };
    });
    write(
      NodePath.join(claude, "projects", "-work-matrix", `${sessionId}.jsonl`),
      records,
      minutes * MIN,
    );
    if (!registry) return;
    const status = registry.status === undefined ? "idle" : registry.status;
    NodeFS.writeFileSync(
      NodePath.join(claude, "sessions", `${sessionId.slice(0, 8)}.json`),
      JSON.stringify({
        pid: registry.pid,
        sessionId,
        kind: "interactive",
        ...(status === null ? {} : { status }),
      }),
    );
  });
  CODEX.forEach(([label, events, minutes], i) => {
    const id = codexCase(i);
    const ago = minutes * MIN;
    write(
      NodePath.join(
        env.AGENTVILLE_CODEX_HOME!,
        "sessions",
        "2026",
        "10",
        "21",
        `rollout-2026-10-21T00-00-00-${id}.jsonl`,
      ),
      [
        { type: "session_meta", timestamp: at(ago + 2000), payload: { id, cwd: "/work/matrix" } },
        {
          type: "response_item",
          timestamp: at(ago + 1000),
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: label }],
          },
        },
        ...events.map((type) => ({ type: "event_msg", timestamp: at(ago), payload: { type } })),
      ],
      ago,
    );
  });
  return env;
}

test.describe("classification matrix", () => {
  test.use({ engineHome: { make: matrixHome } });

  test("an agent that needs you never rests or waits, on the engine and in its row [parity:A3] [parity:A4] [parity:A12]", async ({
    page,
  }) => {
    await openVillage(page);
    await dock(page);
    await caret(page, "__solo").click();
    const { agents } = await agentsOf(page);
    const cases = [
      ...CLAUDE.map(([label, , , , bucket, reason], i) => ({
        label,
        id: `claude-code:${claudeCase(i)}`,
        bucket,
        reason,
      })),
      ...CODEX.map(([label, , , bucket, reason], i) => ({
        label,
        id: `codex:${codexCase(i)}`,
        bucket,
        reason,
      })),
    ];
    for (const { label, id, bucket, reason } of cases) {
      const agent = agents.find((item) => item.id === id);
      expect(agent, label).toBeTruthy();
      if (bucket.startsWith("!")) expect(agent!.bucket, label).not.toBe(bucket.slice(1));
      else expect(agent!.bucket, label).toBe(bucket);
      if (reason) expect(agent!.reason, label).toBe(reason);
      await expect(row(page, id), label).toHaveAttribute("data-bucket", agent!.bucket);
      if (reason) await expect(row(page, id), label).toContainText(reason);
    }
    const shell = agents.find((item) => item.id === `claude-code:${claudeCase(13)}`)!;
    expect(shell.reason).not.toBe("Stopped unexpectedly");
  });
});
