/**
 * Messaging and fleet actions against fake agent inboxes (unix sockets this test owns, inside the
 * engine's sandbox), and restore after a crash against the recording fake `claude`.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import type { SandboxEngine } from "../../../../../packages/agentville-engine/testing/sandbox.ts";
import {
  api,
  claudeId,
  expect,
  FAKE_STARTS,
  fakePeers,
  IDS,
  openVillage,
  reload,
  startedArgs,
  test,
  upstreamModule,
  LOOKED,
} from "./fixtures.ts";

type Agents = { readonly agents: ReadonlyArray<{ id: string; messageWhy: string }> };

const frame = (text: string) =>
  `<cross-session-message from-name="Agentville">\n${text}\n</cross-session-message>`;
const sid = (name: string) => IDS[name]!;
const short = (name: string) => sid(name).slice(0, 8);

const closers: Array<() => Promise<unknown>> = [];
test.afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

/** Gives these agents inboxes and waits until the engine can message them. */
async function inboxes(engine: SandboxEngine, names: string[], silent: string[] = []) {
  const peers = await fakePeers(
    engine,
    names.map((name) => ({ sessionId: sid(name), ack: !silent.includes(name) })),
  );
  closers.push(() => peers.close());
  await engine.until<Agents>("/agents", ({ agents }) =>
    names.every((name) =>
      agents.some((agent) => agent.id === claudeId(name) && agent.messageWhy === ""),
    ),
  );
  const sent = (name: string) => peers.frames(sid(name)).map((f) => f.message.content);
  return { sent, close: (name: string) => peers.close(sid(name)) };
}

const exact = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const fleetButton = (page: Page) => page.getByRole("button", { name: /^Fleet/ });
async function fleet(page: Page, action: string | RegExp) {
  await fleetButton(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: action, exact: typeof action === "string" }).click();
  return dialog;
}
async function onlyTick(page: Page, name: RegExp) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { name })).toBeChecked();
  for (const box of await dialog.locator('input[type="checkbox"]:enabled').all()) {
    await box.uncheck();
  }
  await dialog.getByRole("checkbox", { name }).check();
}

test.describe("messages", () => {
  test.use({ engineEnv: { AGENTVILLE_SELF_SESSION: IDS.leadCi! } });

  test("filters, confirms the exact text and recipients, then reports each receipt [parity:B17]", async ({
    page,
    engine,
  }) => {
    const peers = await inboxes(
      engine,
      ["boss", "leadBlocked", "soloTurn", "leadCi"],
      ["soloTurn"],
    );
    await openVillage(page);
    await exact(page, "Message agents…").click();
    const dialog = page.getByRole("dialog");
    const count = (text: string) => expect(dialog.getByText(text, { exact: true })).toBeVisible();
    await count("3 agents will get it");
    await dialog.getByText(/^Unavailable/).click();
    for (const why of [
      "This is the session Agentville is running in.",
      "Codex threads can't be messaged from here.",
      "Not running, so there's no session to message.",
    ]) {
      await expect(dialog.getByText(why).first()).toBeVisible();
    }
    await dialog.getByRole("button", { name: /^Lead ·/ }).click();
    await count("1 agent will get it");
    await dialog.getByRole("button", { name: /^Boss ·/ }).click();
    await count("2 agents will get it");
    await dialog.getByRole("button", { name: /^Needs you ·/ }).click();
    await count("1 agent will get it");
    await expect(dialog.getByRole("checkbox", { name: /^DB Lead/ })).toBeVisible();
    await exact(page, "Everyone").click();
    await dialog.getByRole("searchbox", { name: "Name contains" }).fill("IG BO");
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await exact(page, "Everyone").click();
    await count("3 agents will get it");

    await exact(page, "Review").click();
    await expect(dialog.getByRole("alert")).toHaveText("Write the message first.");
    const text = "Please pull main and tell me if anything conflicts.";
    const message = dialog.getByRole("textbox", { name: /^Message/ });
    await message.fill(text);
    await message.press("Meta+Enter");
    await expect(dialog.getByRole("heading")).toHaveText("Send this to 3 agents?");
    await expect.poll(() => dialog.locator("pre").textContent()).toBe(frame(text));
    await expect(dialog.getByRole("listitem")).toHaveCount(3);
    // Cmd+Enter never sends; a send here would show up as a second frame below.
    await page.keyboard.press("Meta+Enter");
    await expect(exact(page, "Send to 3 agents")).toBeVisible();
    expect(peers.sent("boss")).toEqual([]);

    await exact(page, "Send to 3 agents").click(LOOKED);
    const recipient = (name: string) => dialog.getByRole("listitem").filter({ hasText: name });
    await expect(recipient("Explain the build")).toContainText("Sent, waiting for receipt…");
    await expect(dialog.getByRole("heading")).toHaveText("Delivered to 2 of 3", {
      timeout: 30_000,
    });
    await expect(recipient("Big Boss")).toContainText("Delivered");
    await expect(recipient("DB Lead")).toContainText("Delivered");
    await expect(recipient("Explain the build")).toContainText("Sent (no receipt in 10 s)");
    for (const name of ["boss", "leadBlocked", "soloTurn"]) {
      expect(peers.sent(name)).toEqual([frame(text)]);
    }
    expect(peers.sent("leadCi")).toEqual([]);
  });

  test("unticked and departed agents get nothing, and the new set is reviewed again [parity:B17]", async ({
    page,
    engine,
  }) => {
    const peers = await inboxes(engine, ["boss", "leadBlocked", "soloTurn", "leadCi"]);
    await openVillage(page);
    // The sheet must work on a narrow screen too.
    await page.setViewportSize({ width: 390, height: 844 });
    await exact(page, "Message agents…").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("checkbox", { name: /^Explain the build/ }).uncheck();
    await expect(dialog.getByText("2 agents will get it")).toBeVisible();
    await dialog.getByRole("textbox", { name: /^Message/ }).fill("The network drops at noon.");
    await exact(page, "Review").click();
    await expect(dialog.getByRole("heading")).toHaveText("Send this to 2 agents?");
    await peers.close("leadBlocked");
    await expect(exact(page, "Review again")).toBeVisible({ timeout: 45_000 });
    await expect(dialog.getByRole("alert")).toHaveText(
      "Recipients changed. Review the list again.",
    );
    await expect(page.getByRole("button", { name: /^Send to / })).toHaveCount(0);
    await exact(page, "Review again").click();
    await expect(dialog.getByRole("heading")).toHaveText("Send this to 1 agent?");
    await exact(page, "Send to 1 agent").click(LOOKED);
    await expect(dialog.getByRole("heading")).toHaveText("Delivered to 1 of 1");
    expect(peers.sent("boss")).toEqual([frame("The network drops at noon.")]);
    expect(peers.sent("leadBlocked")).toEqual([]);
    expect(peers.sent("soloTurn")).toEqual([]);
  });

  test("messaging one agent reviews first, then sends exactly one frame [parity:B16]", async ({
    page,
    engine,
  }) => {
    const peers = await inboxes(engine, ["boss", "soloTurn"]);
    await openVillage(page);
    const dialog = await fleet(page, "Message one agent");
    await dialog.getByRole("radio", { name: /^Big Boss/ }).check();
    await dialog.getByRole("textbox", { name: /^Message/ }).fill("One only.");
    await exact(page, "Review").click();
    await expect(dialog.getByRole("heading")).toHaveText("Send this to 1 agent?");
    expect(peers.sent("boss")).toEqual([]);
    await exact(page, "Send to 1 agent").click(LOOKED);
    await expect(dialog.getByRole("heading")).toHaveText("Delivered to 1 of 1");
    expect(peers.sent("boss")).toEqual([frame("One only.")]);
    expect(peers.sent("soloTurn")).toEqual([]);
  });

  test("sends need a confirm token, the app's origin and a session [parity:J3] [parity:B18]", async ({
    page,
    engine,
    playwright,
    baseURL,
  }) => {
    const peers = await inboxes(engine, ["boss"]);
    await openVillage(page);
    for (const [path, body] of [
      ["/message/send", {}],
      ["/broadcast/send", { ids: [claudeId("boss")], text: "x" }],
      ["/fleet/send", { action: "offline" }],
    ] as const) {
      expect((await api(page).post(path, body)).status()).toBe(409);
      const foreign = await page.request.post(`/api/agentville${path}`, {
        data: body,
        headers: { origin: "http://127.0.0.1:1" },
      });
      expect(foreign.status()).toBe(403);
    }
    const anonymous = await playwright.request.newContext({
      baseURL: baseURL!,
      storageState: { cookies: [], origins: [] },
    });
    const unsigned = await anonymous.post("/api/agentville/message/preview", {
      data: {},
      headers: { origin: baseURL! },
    });
    expect(unsigned.status()).toBe(401);
    await anonymous.dispose();
    expect(peers.sent("boss")).toEqual([]);
  });
});

test.describe("fleet actions", () => {
  test("reboot prep sends to the ticked boss only and pauses the fleet [parity:B18]", async ({
    page,
    engine,
  }) => {
    const peers = await inboxes(engine, ["boss", "soloTurn"]);
    await openVillage(page);
    const dialog = await fleet(page, /^Prep for laptop reboot/);
    await expect(dialog.locator("section").first()).toContainText("Big Boss");
    await expect(dialog.locator("section").first()).toContainText("Relays to");
    const codex = dialog.locator("section").filter({ hasText: "Can't be messaged: Codex" });
    await expect(codex.first().getByRole("checkbox")).toBeDisabled();
    await onlyTick(page, /^Big Boss/);
    expect(peers.sent("boss")).toEqual([]);
    await exact(page, "Send (1)").click(LOOKED);
    await expect(dialog.getByRole("status")).toContainText("Delivered · 1 / 1");
    await expect(
      dialog.getByRole("heading", { name: "Run these yourself after reboot" }),
    ).toBeVisible();
    expect(peers.sent("boss")).toHaveLength(1);
    expect(peers.sent("boss")[0]).toMatch(
      /^<cross-session-message from-name="Agentville">\n\[Agentville · prep for laptop reboot\]/,
    );
    expect(peers.sent("boss")[0]).toContain("Forward this exact message to every lead");
    expect(peers.sent("soloTurn")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(fleetButton(page)).toHaveText(/Fleet · Paused/);
  });

  test('continue sends exactly "continue" to the agent that errored [parity:B18]', async ({
    page,
    engine,
  }) => {
    const peers = await inboxes(engine, ["boss", "soloError"]);
    await openVillage(page);
    const dialog = await fleet(page, "Continue stuck agents (1)");
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await exact(page, "Send “continue” (1)").click(LOOKED);
    await expect(dialog.getByRole("status")).toContainText("Delivered · 1 / 1");
    expect(peers.sent("soloError")).toEqual([frame("continue")]);
    expect(peers.sent("boss")).toEqual([]);
  });

  test("an edited internet-loss prep is what gets sent, and Resume follows up [parity:B18]", async ({
    page,
    engine,
  }) => {
    const peers = await inboxes(engine, ["boss", "soloTurn"]);
    await openVillage(page);
    const dialog = await fleet(page, /^Prep for internet loss/);
    await onlyTick(page, /^Explain the build/);
    const message = dialog.getByRole("textbox", { name: /^Message/ });
    const preview = dialog
      .locator("section")
      .filter({ hasText: "Explain the build" })
      .locator("pre");
    const composed = "Hold on, Explain the build: pause in demo-app.";
    await message.fill("Hold on, {name}: pause in {project}.");
    await expect(preview).toContainText(composed);
    await exact(page, "Reset to default").click();
    await expect(preview).toContainText("[Agentville · prep for internet loss]");
    await message.fill("Hold on, {name}: pause in {project}.");
    await expect(preview).toContainText(composed);
    await exact(page, "Send (1)").click(LOOKED);
    await expect(dialog.getByRole("status")).toContainText("Delivered · 1 / 1");
    expect(peers.sent("soloTurn")).toEqual([frame(composed)]);
    await page.keyboard.press("Escape");

    // The network coming back is what offers Resume.
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByText("Agents paused (1)")).toBeVisible();
    await exact(page, "Resume").click();
    await onlyTick(page, /^Explain the build/);
    await exact(page, "Send (1)").click(LOOKED);
    await expect(dialog.getByRole("status")).toContainText("Delivered · 1 / 1");
    expect(peers.sent("soloTurn")).toHaveLength(2);
    expect(peers.sent("soloTurn")[1]).toContain("[Agentville · resume]");
    expect(peers.sent("boss")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(fleetButton(page)).not.toHaveText(/Paused/);
  });
});

const helpers = await upstreamModule<{
  readonly prepareHome: (dir: string) => Record<string, string>;
}>("e2e/helpers.mjs");
const CRASHED_BOOT = Date.now() - 2 * 3_600_000;
const THIS_BOOT = Date.now() - 15 * 60_000;

/** The default home as a crash leaves it: a running set from the earlier boot, processes gone. */
function crashedHome(dir: string) {
  const env = helpers.prepareHome(dir);
  const seen = Math.floor((THIS_BOOT - 20 * 60_000) / 60_000) * 60_000;
  const cwd = NodePath.join(dir, "work", "demo-app");
  const entry = (key: string, kind: string, name: string, role: string, important: boolean) => ({
    kind,
    id: claudeId(key),
    ...(kind === "job" && { short: short(key) }),
    sid: sid(key),
    name,
    project: "demo-app",
    cwd,
    role,
    important,
    seen,
  });
  const running = [
    entry("boss", "job", "Big Boss", "boss", false),
    entry("leadBlocked", "job", "DB Lead", "lead", true),
    entry("leadCi", "job", "CI Lead", "lead", true),
    entry("leadBuilding", "job", "API Lead", "lead", false),
    entry("soloTurn", "session", "Explain the build", "solo", true),
    {
      kind: "codex",
      id: "codex:gone-thread",
      sid: "gone-thread",
      name: "Release notes",
      project: "codex-app",
      cwd,
      role: "solo",
      important: true,
      seen,
    },
  ];
  const data = NodePath.join(dir, "data");
  NodeFS.mkdirSync(data, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(data, "restore.json"),
    JSON.stringify({ boot: CRASHED_BOOT, at: seen, previous: null, dismissed: 0, running }),
  );
  // CI Lead came back by itself, so it keeps its process.
  for (const key of ["boss", "leadBlocked", "leadBuilding", "soloTurn"]) {
    NodeFS.rmSync(NodePath.join(env.AGENTVILLE_CLAUDE_HOME!, "sessions", `${short(key)}.json`), {
      force: true,
    });
  }
  return env;
}

test.describe("restore after crash", () => {
  test.use({
    engineHome: { make: crashedHome },
    engineEnv: {
      ...FAKE_STARTS,
      AGENTVILLE_BOOT_TIME: String(THIS_BOOT),
      AGENTVILLE_RESTORE_WAIT_MS: "4000",
    },
  });

  test("Dismiss hides the notice for this boot but keeps the menu entry [parity:B19]", async ({
    page,
  }) => {
    await openVillage(page);
    const notice = page.getByText("Your Mac restarted: 5 agents were running.");
    await expect(notice).toBeVisible();
    await exact(page, "Dismiss").click();
    await expect(notice).toHaveCount(0);
    await reload(page);
    await fleetButton(page).click();
    await expect(exact(page, "Restore after crash (5)")).toBeEnabled();
    await expect(page.getByText(/^Your Mac restarted/)).toHaveCount(0);
  });

  test("shows the commands, restarts the chosen jobs and messages the boss [parity:B19]", async ({
    page,
    engine,
  }) => {
    // Listens where the revived boss will advertise its inbox, without marking it as running now.
    const peers = await fakePeers(engine, [{ sessionId: sid("boss") }]);
    closers.push(() => peers.close());
    NodeFS.rmSync(
      NodePath.join(engine.env.AGENTVILLE_CLAUDE_HOME!, "sessions", `${short("boss")}.json`),
    );
    await openVillage(page);
    const dialog = await fleet(page, "Restore after crash (5)");
    await expect(dialog.getByRole("checkbox")).toHaveCount(3);
    await expect(dialog.getByRole("checkbox", { name: /^DB Lead.*★ Important/ })).toBeChecked();
    await expect(dialog).toContainText(`claude --resume ${IDS.soloTurn}`);
    await expect(dialog).toContainText("Codex thread — reopen it in the Codex app");
    await dialog.getByRole("checkbox", { name: /^API Lead/ }).uncheck();
    await exact(page, "Review (2)").click();

    const job = (name: string) => dialog.locator("section").filter({ hasText: name });
    await expect(job("Big Boss").locator("pre").first()).toHaveText(
      `claude respawn ${short("boss")}`,
    );
    await expect(job("DB Lead")).toContainText(`claude --bg --resume ${IDS.leadBlocked}`);
    await expect(
      dialog.getByRole("heading", { name: "Then send this message to Big Boss" }),
    ).toBeVisible();
    await expect(dialog).toContainText("You were restarted after the computer crashed.");
    await expect(dialog).not.toContainText("sk-ant-");
    expect(startedArgs(engine)).toEqual([]);
    expect(peers.frames(sid("boss"))).toEqual([]);

    await exact(page, "Restart (2)").click(LOOKED);
    const result = (name: string) =>
      dialog.getByRole("status").locator("p").filter({ hasText: name });
    await expect(result("Big Boss")).toContainText("Restored", { timeout: 45_000 });
    await expect(result("Big Boss")).toContainText("Delivered");
    await expect(result("DB Lead")).toContainText("Restored");
    await expect(result("DB Lead")).not.toContainText("Delivered");
    expect(startedArgs(engine)).toEqual([
      ["respawn", short("boss")],
      ["respawn", short("leadBlocked")],
    ]);
    expect(peers.frames(sid("boss"))).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(page.getByText("Your Mac restarted: 3 agents were running.")).toBeVisible();
  });
});
