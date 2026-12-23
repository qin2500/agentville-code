/**
 * The pause on an outgoing message's countdown, from the pop-up through Agentville Code to the
 * engine that does the sending. The gateway and its sender are fakes; nothing leaves the sandbox.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import type { SandboxEngine } from "../../../../../packages/agentville-engine/testing/sandbox.ts";
import { expect, openVillage, test, upstreamModule } from "./fixtures.ts";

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
const outbox = async (engine: SandboxEngine) =>
  (
    await engine.json<{
      gateway: { outbox: { paused: boolean; createdAt: number }[] };
    }>("/agents")
  ).gateway.outbox;

/** Puts a message in the outbox and starts the engine on it, so its countdown begins now. */
async function waiting(engine: SandboxEngine) {
  await engine.stop();
  NodeFS.writeFileSync(
    NodePath.join(engine.dataDir, "gateway-outbox.json"),
    JSON.stringify([
      {
        id: "o-1",
        kind: "ask",
        agentId: "a",
        agentName: "Lead",
        to: "robin",
        key: "",
        subject: "Late invoices",
        body: "Which invoices are late?",
        tier: "fyi",
        createdAt: Date.now(),
        status: "pending",
      },
    ]),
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
