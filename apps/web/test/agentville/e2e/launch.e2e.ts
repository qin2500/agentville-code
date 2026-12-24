/**
 * Starting, stopping and forking agents, and finding old conversations. The engine runs the
 * recording fake `claude`, so every assertion about a command reads what reached it.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import {
  api,
  claudeId,
  expect,
  FAKE_STARTS,
  IDS,
  openVillage,
  row,
  startedArgs,
  test,
  upstreamModule,
  LOOKED,
} from "./fixtures.ts";

type Agents = {
  readonly agents: ReadonlyArray<{ id: string; name: string; live: boolean; bucket: string }>;
};

const short = (name: string) => IDS[name]!.slice(0, 8);
const menuItem = async (page: Page, id: string, item: string) => {
  await row(page, id).click({ button: "right" });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

test.describe("launching", () => {
  test.use({ engineEnv: FAKE_STARTS });

  test("new agent shows the exact command, starts once and the agent appears [parity:B1]", async ({
    page,
    engine,
  }) => {
    await openVillage(page);
    await page.getByRole("button", { name: "New agent", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New agent" });
    const prompt = dialog.getByRole("textbox", { name: "Prompt" });
    await prompt.fill("   ");
    await dialog.getByRole("button", { name: "Review…" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Write a prompt for the new agent.");

    const cwd = NodePath.join(engine.dir, "work", "demo-app");
    await dialog
      .locator("select")
      .filter({ has: page.locator("option", { hasText: /^demo-app \(/ }) })
      .selectOption(cwd);
    await prompt.fill("Write the release notes for v2");
    await dialog.locator('input[name="name"]').fill("Release notes");
    await dialog.locator('select[name="model"]').selectOption("sonnet");
    await dialog.locator('select[name="effort"]').selectOption("high");
    await dialog.locator('select[name="permissionMode"]').selectOption("acceptEdits");
    await expect(
      dialog.locator('select[name="permissionMode"] option[value="bypassPermissions"]'),
    ).toHaveCount(0);
    await dialog.getByRole("checkbox", { name: "Work in a new git worktree" }).check();
    await dialog.getByRole("button", { name: "Review…" }).click();
    await expect(dialog.locator("pre")).toHaveText(
      "claude --bg '--name=Release notes' --model=sonnet --effort=high --permission-mode=acceptEdits --worktree -- 'Write the release notes for v2'",
    );
    await expect(dialog).toContainText(cwd);
    expect(startedArgs(engine)).toEqual([]);

    await dialog.getByRole("button", { name: "Start agent" }).click(LOOKED);
    const done = page.getByRole("dialog", { name: "Started Release notes" });
    await expect(done.getByRole("status")).toContainText("New background job");
    expect(startedArgs(engine)).toEqual([
      [
        "--bg",
        "--name=Release notes",
        "--model=sonnet",
        "--effort=high",
        "--permission-mode=acceptEdits",
        "--worktree",
        "--",
        "Write the release notes for v2",
      ],
    ]);
    await engine.until<Agents>("/agents", ({ agents }) =>
      agents.some((agent) => agent.name === "Release notes"),
    );
    await done.getByRole("button", { name: "Done" }).click(LOOKED);
    await expect(done).toBeHidden();
    await page.getByRole("searchbox", { name: "Search agents" }).fill("Release notes");
    await expect(
      page.locator("[data-av-row]").filter({ hasText: "Release notes" }).first(),
    ).toBeVisible();
  });

  test("stop job runs only after the command was shown [parity:B3]", async ({ page, engine }) => {
    await openVillage(page);
    await menuItem(page, claudeId("leadCi"), "Stop job…");
    const dialog = page.getByRole("dialog", { name: "Stop job" });
    await expect(dialog).toContainText("CI Lead");
    await dialog.getByRole("button", { name: "Review…" }).click();
    await expect(dialog.locator("pre")).toHaveText(`claude stop ${short("leadCi")}`);
    expect(startedArgs(engine)).toEqual([]);
    await dialog.getByRole("button", { name: "Stop job", exact: true }).click(LOOKED);
    const done = page.getByRole("dialog", { name: "Stopped CI Lead" });
    await expect(done.getByRole("status")).toHaveText(
      `Its conversation is kept: claude attach ${short("leadCi")} opens it again.`,
    );
    await done.getByRole("button", { name: "Done" }).click(LOOKED);
    await expect(done).toBeHidden();
    expect(startedArgs(engine)).toEqual([["stop", short("leadCi")]]);
    await engine.until<Agents>("/agents", ({ agents }) =>
      agents.some((agent) => agent.id === claudeId("leadCi") && !agent.live),
    );
  });

  test("fork starts a copy; an interactive session is never offered a stop [parity:B4]", async ({
    page,
    engine,
  }) => {
    await openVillage(page);
    await row(page, claudeId("soloTurn")).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Fork…" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Stop job…" })).toHaveCount(0);
    const refused = await api(page).post("/act/preview", {
      kind: "stop",
      id: claudeId("soloTurn"),
    });
    expect(refused.status()).toBe(409);
    expect(await refused.text()).toContain("This is an interactive session, not a background job.");

    await page.getByRole("menuitem", { name: "Fork…" }).click();
    const dialog = page.getByRole("dialog", { name: "Fork agent" });
    await dialog.locator('input[name="name"]').fill("Explain, take two");
    await dialog.getByRole("button", { name: "Review…" }).click();
    await expect(dialog.locator("pre")).toHaveText(
      `claude --resume ${IDS.soloTurn} --fork-session --bg '--name=Explain, take two'`,
    );
    expect(startedArgs(engine)).toEqual([]);
    await dialog.getByRole("button", { name: "Fork agent" }).click(LOOKED);
    const done = page.getByRole("dialog", { name: /^Forked / });
    await expect(done.getByRole("status")).toContainText("New background job");
    await done.getByRole("button", { name: "Done" }).click(LOOKED);
    await expect(done).toBeHidden();
    expect(startedArgs(engine)).toEqual([
      ["--resume", IDS.soloTurn, "--fork-session", "--bg", "--name=Explain, take two"],
    ]);
  });
});

const OLD_SESSION = "eeeeeeee-0000-4000-8000-0000000000e1";
const helpers = await upstreamModule<{
  readonly prepareHome: (dir: string) => Record<string, string>;
}>("e2e/helpers.mjs");

/** The default home plus a three-day-old conversation that was named late in its file. */
function homeWithOldConversation(dir: string) {
  const env = helpers.prepareHome(dir);
  const cwd = NodePath.join(dir, "work", "demo-app");
  const at = new Date(Date.now() - 3 * 86_400_000);
  const timestamp = at.toISOString();
  const file = NodePath.join(
    env.AGENTVILLE_CLAUDE_HOME!,
    "projects",
    "-work-demo-app",
    `${OLD_SESSION}.jsonl`,
  );
  const records = [
    {
      type: "user",
      sessionId: OLD_SESSION,
      cwd,
      uuid: "o",
      timestamp,
      message: { role: "user", content: "Old prompt" },
    },
    {
      type: "assistant",
      timestamp,
      message: { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] },
    },
    { type: "agent-name", agentName: "invoice-bot", sessionId: OLD_SESSION },
  ];
  NodeFS.writeFileSync(file, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  NodeFS.utimesSync(file, at, at);
  return env;
}

test.describe("conversation search", () => {
  test.use({ engineHome: { make: homeWithOldConversation } });

  test("finds a resting conversation by name and reveals its agent [parity:D8]", async ({
    page,
  }) => {
    await openVillage(page);
    // The docked list is the one that unfolds a selected resting solo.
    await page.locator("#btn-full").click();
    await page.getByRole("searchbox", { name: "Search agents" }).fill("invoice");
    const results = page.locator('[data-av-sec="conv"]');
    await expect(results.getByRole("heading")).toHaveText("Conversations by name · 1");
    const hit = results.getByRole("button", { name: /invoice-bot/ });
    await expect(hit).toContainText("demo-app · 3d ago · now “Old prompt”");
    await hit.click();
    const found = row(page, `claude-code:${OLD_SESSION}`);
    await expect(found).toHaveAttribute("aria-current", "true");
    await expect(found).toContainText("Old prompt");

    await page.getByRole("button", { name: "Notification settings" }).click();
    for (const name of [/needs your input/, /agent finishes/, /checks start failing/]) {
      await expect(page.getByRole("checkbox", { name })).not.toBeChecked();
    }
  });
});
