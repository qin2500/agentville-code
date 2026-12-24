/**
 * The pause on an outgoing message's countdown, from the pop-up through Agentville Code to the
 * engine that does the sending. The gateway and its sender are fakes; nothing leaves the sandbox.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import type { SandboxEngine } from "../../../../../packages/agentville-engine/testing/sandbox.ts";
import { expect, openVillage, test, upstreamModule, LOOKED } from "./fixtures.ts";
import { signInFile } from "./ports.ts";

const SECONDS = 25;
const { prepareHome } = await upstreamModule<{
  readonly prepareHome: (dir: string) => Record<string, string>;
}>("e2e/helpers.mjs");

/** An MCP server that only notes the subject of each message it is asked to send. */
const SENDER = (log: string) => `import fs from "node:fs";
import readline from "node:readline";
const answer = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const call = JSON.parse(line);
  if (call.id === undefined) return;
  if (call.method === "initialize")
    return answer(call.id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
  if (call.method !== "tools/call") return answer(call.id, {});
  fs.appendFileSync(${JSON.stringify(log)}, call.params.arguments.subject + "\\n");
  answer(call.id, { content: [{ type: "text", text: "ok" }] });
});
`;

test.use({
  engineEnv: { AGENTVILLE_SAMPLE_MS: "60000" }, // the timer that sends due messages is off without it
  engineHome: {
    make: (dir: string) => {
      const env = prepareHome(dir);
      const at = (...parts: string[]) => NodePath.join(dir, ...parts);
      const workdir = at("gateway", "work");
      const inbox = at("gateway/.claude/projects", workdir.replaceAll(/[^a-zA-Z0-9]/g, "-"));
      for (const folder of [at("data"), workdir, inbox])
        NodeFS.mkdirSync(folder, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(inbox, "11111111-1111-4111-8111-111111111111.jsonl"), "");
      NodeFS.writeFileSync(at("sender.mjs"), SENDER(at("sent.log")));
      const put = (file: string, value: unknown) =>
        NodeFS.writeFileSync(at("data", file), JSON.stringify(value));
      put("gateway.json", {
        home: at("gateway"),
        name: "Gateway",
        workdir,
        keepAlive: false,
        sender: {
          command: process.execPath,
          args: [at("sender.mjs")],
          askTool: "ask",
          replyTool: "reply",
        },
      });
      put("gateway-route-settings.json", { autoSendSeconds: SECONDS });
      return env;
    },
  },
});

const sent = (engine: SandboxEngine) => {
  const file = NodePath.join(engine.dir, "sent.log");
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim().split("\n") : [];
};
const card = (page: Page) => page.getByRole("dialog", { name: "Lead wants to send to robin" });
// An engine that has just started answers once or twice before it knows its gateway.
const outbox = async (engine: SandboxEngine) =>
  (
    await engine.json<{
      gateway: {
        outbox: { id: string; paused: boolean; held: boolean; createdAt: number }[];
      } | null;
    }>("/agents")
  ).gateway?.outbox ?? [];

/** The titles of the notifications the page showed, after `recordNotifications`. */
const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told);
const recordNotifications = (page: Page) =>
  page.addInitScript(() => {
    const told: string[] = [];
    class Recorded extends EventTarget {
      static permission = "granted";
      constructor(title: string) {
        super();
        told.push(title);
      }
      close() {}
    }
    Object.assign(window, { told, Notification: Recorded });
  });

/** Puts messages in the outbox and starts the engine on them, so their countdown begins now. */
async function waiting(engine: SandboxEngine, subjects = ["Late invoices"]) {
  await engine.stop();
  NodeFS.writeFileSync(
    NodePath.join(engine.dataDir, "gateway-outbox.json"),
    JSON.stringify(
      subjects.map((subject, i) => ({
        id: `o-${i + 1}`,
        kind: "ask",
        agentId: "a",
        agentName: "Lead",
        to: "robin",
        key: "",
        subject,
        body: "Which invoices are late?",
        tier: "fyi",
        createdAt: Date.now(),
        status: "pending",
      })),
    ),
  );
  await engine.start();
  await engine.json("/gateway/status");
}

test("[parity:H4] a message waits while the pointer is on it, past its deadline, and sends once after", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await waiting(engine);
  await expect(card(page)).toContainText("Sends by itself in", { timeout: 15_000 });
  await card(page).locator("pre").hover();
  await expect(card(page)).toContainText("Paused while you're here");
  await expect.poll(async () => (await outbox(engine))[0]?.paused).toBe(true);
  const { createdAt } = (await outbox(engine))[0]!;
  await expect
    .poll(() => Date.now() - createdAt, { timeout: 60_000 })
    .toBeGreaterThan((SECONDS + 6) * 1000);
  expect(sent(engine)).toEqual([]);
  await expect(card(page)).toContainText("Paused while you're here");

  await page.mouse.move(5, 5);
  await expect(card(page)).toContainText("Sends by itself in");
  await expect.poll(() => sent(engine), { timeout: 60_000 }).toEqual(["Late invoices"]);
  await expect(card(page)).toHaveCount(0);
  expect(sent(engine)).toEqual(["Late invoices"]);
});

// The window the desktop app starts with.
test("[parity:H2] finding D30: at the app's start size every control of a dialog can be used beside the card", async ({
  page,
  engine,
}) => {
  await page.setViewportSize({ width: 1100, height: 780 });
  await openVillage(page);
  await waiting(engine);
  await card(page).getByRole("button", { name: "Hold" }).click({ timeout: 15_000 });
  await expect(card(page)).toContainText("Waiting for you");
  await page.mouse.move(5, 5);
  const usable = async (name: string) => {
    const dialog = page.getByRole("dialog", { name, exact: true });
    await expect(dialog).toBeVisible();
    const controls = await dialog.locator("button:enabled, input:visible, select, textarea").all();
    expect(controls.length).toBeGreaterThan(2);
    // A trial click fails when something else would take the click.
    for (const control of controls) await control.click({ trial: true });
    await expect(card(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  };
  await page.getByRole("button", { name: "New agent", exact: true }).click();
  await expect(page.getByRole("button", { name: "Show", exact: true })).toBeVisible();
  await usable("New agent");
  await expect(card(page).getByRole("button", { name: "Approve and send" })).toBeVisible();
  await page.goto("/settings/connections");
  await page.getByRole("button", { name: "Add environment", exact: true }).click();
  await usable("Add Environment");
  expect(sent(engine)).toEqual([]);
});

test("[parity:H4] finding M7: a slow double click on Approve sends that message, not the one that slides under the pointer", async ({
  page,
  engine,
}) => {
  await openVillage(page);
  await waiting(engine, ["Late invoices", "New prices"]);
  await expect(card(page)).toHaveCount(2, { timeout: 15_000 });
  // Pointed at, neither goes out by itself.
  await card(page).last().hover();
  await expect(card(page).last()).toContainText("Paused while you're here");
  const { createdAt } = (await outbox(engine))[0]!;
  await expect.poll(() => Date.now() - createdAt).toBeGreaterThan(3_000);
  const approve = card(page).getByRole("button", { name: "Approve and send" });
  const place = await approve.last().boundingBox();
  // The two clicks are 300 ms apart: each press and each pause takes the delay.
  await approve.last().dblclick({ delay: 150 });
  await expect.poll(() => sent(engine)).toEqual(["New prices"]);
  await expect(card(page)).toHaveCount(1);
  await expect(card(page)).toContainText("Late invoices");
  await expect.poll(async () => (await outbox(engine)).map(({ id }) => id)).toEqual(["o-1"]);
  // The other one's button is where the pointer is.
  expect((await approve.boundingBox())!.y).toBeCloseTo(place!.y, 0);

  await approve.click(LOOKED);
  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => sent(engine)).toEqual(["New prices", "Late invoices"]);
});

test("[parity:H4] another window shows the engine's pause, and it runs out when the hovering window is gone", async ({
  page,
  context,
  engine,
}) => {
  const other = await context.newPage();
  await openVillage(other);
  await openVillage(page);
  await waiting(engine);
  await expect(card(other)).toContainText("Sends by itself in", { timeout: 15_000 });
  await card(page).locator("pre").hover();
  // Nobody points at this one: it can only know from the engine.
  await expect(card(other)).toContainText("Paused while you're here");

  // A window that goes away without a word, as when it crashes.
  await page.route("**/gateway/outbox/pause", (route) => route.abort());
  await page.close();
  await expect(card(other)).toContainText("Sends by itself in", { timeout: 15_000 });
  await expect.poll(async () => (await outbox(engine))[0]?.paused).toBe(false);
  await expect.poll(() => sent(engine), { timeout: 60_000 }).toEqual(["Late invoices"]);
});

/** The last thread's project, in the folder of an engine that may be gone. */
let project: string | undefined;
async function changeProject(page: Page, projectId: string, change: Record<string, unknown>) {
  const origin = `http://127.0.0.1:${process.env.AVC_E2E_WEB_PORT}`;
  const response = await page.request.post(`${origin}/api/projects/mutate`, {
    headers: { origin },
    data: { commandId: NodeCrypto.randomUUID(), projectId, ...change },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
// The server outlives this file, and its threads would join the next test's agents.
test.afterAll(async ({ browser, session }) => {
  if (!project) return;
  const page = await browser.newPage({ storageState: session });
  await changeProject(page, project, { type: "project.delete", force: true });
  await page.close();
});

/** A thread of the free replay provider, which is the only one on. */
async function openThread(page: Page, engine: SandboxEngine) {
  await openVillage(page);
  if (project) await changeProject(page, project, { type: "project.delete", force: true });
  const workspaceRoot = NodePath.join(engine.dir, "message-demo");
  NodeFS.mkdirSync(workspaceRoot);
  project = NodeCrypto.randomUUID();
  const create = { type: "project.create", title: "message-demo", workspaceRoot };
  await changeProject(page, project, create);
  await page.getByRole("button", { name: "New thread", exact: true }).click();
  const composer = page.getByRole("textbox").last();
  await composer.fill("Give me a short tour");
  await composer.press("Enter");
  await expect(page.getByText("This turn is a replay.", { exact: false })).toBeVisible({
    timeout: 60_000,
  });
}

const elsewhere: ReadonlyArray<[string, typeof openThread]> = [
  ["Settings", (page) => page.goto("/settings/general").then(() => undefined)],
  ["a thread", openThread],
];
for (const [name, open] of elsewhere) {
  test(`[parity:H4] finding D24: a message that arrives on ${name} shows its card and notification, and Hold keeps it`, async ({
    page,
    engine,
  }) => {
    await recordNotifications(page);
    await open(page, engine);
    // The engine's first answer, so that the message below is a new one.
    await page.waitForResponse("**/api/agentville/agents", { timeout: 90_000 });
    await waiting(engine);
    const { createdAt } = (await outbox(engine))[0]!;
    // Long before it goes, so this fails while the message can still be stopped.
    await expect(card(page)).toContainText("Sends by itself in", {
      timeout: createdAt + 15_000 - Date.now(),
    });
    await expect(card(page).getByRole("button", { name: "Approve and send" })).toBeVisible();
    await expect(card(page).getByRole("button", { name: "Reject" })).toBeVisible();
    await card(page).getByRole("button", { name: "Hold" }).click();
    await expect(card(page)).toContainText("Held: waits for you");
    expect(await told(page)).toEqual(["Lead wants to send"]);
    await expect
      .poll(() => Date.now() - createdAt, { timeout: 60_000 })
      .toBeGreaterThan((SECONDS + 6) * 1000);
    expect(sent(engine)).toEqual([]);
    await expect(card(page)).toContainText("Held: waits for you");
  });
}

test("[parity:H4] two windows on other pages share one notification, and a decision in one clears both", async ({
  page,
  context,
  engine,
}) => {
  const other = await context.newPage();
  await recordNotifications(page);
  await recordNotifications(other);
  await other.goto("/settings/agentville");
  await page.goto("/settings/general");
  await page.waitForResponse("**/api/agentville/agents", { timeout: 90_000 });
  await waiting(engine);
  await expect(card(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(card(other)).toHaveCount(1);
  await card(page).getByRole("button", { name: "Reject" }).click(LOOKED);
  await expect(card(page)).toHaveCount(0);
  await expect(card(other)).toHaveCount(0);
  expect([...(await told(page)), ...(await told(other))]).toEqual(["Lead wants to send"]);
  expect(sent(engine)).toEqual([]);
});

test("[parity:H4] a window that opens just after a message came leaves its notification to the one that was there", async ({
  page,
  context,
  engine,
}) => {
  const AGENTS = "**/api/agentville/agents";
  const opening = await context.newPage();
  await recordNotifications(page);
  await recordNotifications(opening);
  await page.goto("/settings/general");
  await page.waitForResponse(AGENTS, { timeout: 90_000 });
  // This window hears of the message only once the other one has shown it.
  const asks: (() => void)[] = [];
  let shown = false;
  await page.route(AGENTS, async (route) => {
    if (!shown) await new Promise<void>((resolve) => asks.push(resolve));
    await route.continue();
  });
  await waiting(engine);
  await expect.poll(async () => (await outbox(engine)).length).toBe(1);
  await opening.goto("/settings/agentville");
  await expect(card(opening)).toHaveCount(1, { timeout: 15_000 });
  await expect(card(page)).toHaveCount(0);
  shown = true;
  for (const answer of asks) answer();
  await expect(card(page)).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => told(page)).toEqual(["Lead wants to send"]);
  expect(await told(opening)).toEqual([]);

  // A reload shows the card again, and tells nothing again.
  await card(page).getByRole("button", { name: "Hold" }).click();
  await expect(card(page)).toContainText("Held: waits for you");
  for (const window of [page, opening]) {
    await window.reload();
    await expect(card(window)).toHaveCount(1, { timeout: 15_000 });
    const next = () => window.waitForResponse(AGENTS, { timeout: 30_000 });
    await next();
    await next();
    expect(await told(window)).toEqual([]);
  }
  expect(sent(engine)).toEqual([]);
});

test("[parity:H4] finding D24: moving between pages keeps the card and its time, and Hold works after the move", async ({
  page,
  engine,
}) => {
  await recordNotifications(page);
  await openThread(page, engine);
  await waiting(engine);
  await expect(card(page)).toContainText("Sends by itself in", { timeout: 15_000 });
  const left = async () =>
    Number(/Sends by itself in (\d+) s/.exec((await card(page).textContent())!)?.[1]);
  const before = await left();
  // Links and buttons, so the app stays the same one: a reload would be a new page.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(card(page)).toHaveCount(1);
  await expect(card(page)).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(card(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Village", exact: true }).click();
  await expect(page).toHaveURL(/\/village/);
  await expect(card(page)).toHaveCount(1);
  // Not started again, and still running: the moves alone can take less than a second.
  expect(await left()).toBeLessThanOrEqual(before);
  await expect.poll(left).toBeLessThan(before);
  await card(page).getByRole("button", { name: "Hold" }).click();
  await expect(card(page)).toContainText("Held: waits for you");
  await expect.poll(async () => (await outbox(engine))[0]?.held).toBe(true);
  expect(await told(page)).toEqual(["Lead wants to send"]);
  expect(sent(engine)).toEqual([]);
});

test("[parity:H4] a Hold the engine never got is not shown as held, and works once the engine is back", async ({
  page,
  engine,
}) => {
  await page.goto("/settings/general");
  await waiting(engine);
  await expect(card(page)).toContainText("Sends by itself in", { timeout: 15_000 });
  await engine.stop();
  await card(page).getByRole("button", { name: "Hold" }).click();
  await expect(card(page).getByRole("alert")).toContainText("engine is not running");
  await expect(card(page)).not.toContainText("Held");
  await engine.start();
  await card(page).getByRole("button", { name: "Hold" }).click();
  await expect(card(page)).toContainText("Held: waits for you");
  await expect.poll(async () => (await outbox(engine))[0]?.held).toBe(true);
  expect(sent(engine)).toEqual([]);
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("[parity:H4] finding D24: a message that came before the sign-in shows right after it, with the time really left", async ({
    page,
    engine,
  }) => {
    await page.goto("/settings/general");
    const code = page.getByRole("textbox");
    await expect(code).toBeVisible({ timeout: 90_000 });
    await waiting(engine);
    const { createdAt } = (await outbox(engine))[0]!;
    await expect(card(page)).toHaveCount(0);
    const file = NodeFS.readFileSync(signInFile(process.env.AVC_E2E_WEB_PORT!), "utf8");
    await code.fill(NodeFS.readFileSync(file, "utf8").trim());
    await code.press("Enter");
    await expect(card(page)).toContainText("Sends by itself in", { timeout: 20_000 });
    const text = await card(page).textContent();
    const left = Number(/Sends by itself in (\d+) s/.exec(text!)?.[1]);
    const really = (createdAt + SECONDS * 1000 - Date.now()) / 1000;
    expect(Math.abs(left - really)).toBeLessThan(2.5);
    await card(page).getByRole("button", { name: "Hold" }).click();
    await expect(card(page)).toContainText("Held: waits for you");
    expect(sent(engine)).toEqual([]);
  });
});
