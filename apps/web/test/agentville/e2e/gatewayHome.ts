/** A fake message gateway for the engine and the messages it asks about. Nothing leaves the sandbox. */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import type { SandboxEngine } from "../../../../../packages/agentville-engine/testing/sandbox.ts";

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

/** Gives an engine's home in `dir` a gateway. With 0 seconds its messages wait for the person. */
export function addGateway(dir: string, autoSendSeconds: number) {
  const at = (...parts: string[]) => NodePath.join(dir, ...parts);
  const workdir = at("gateway", "work");
  const inbox = at("gateway/.claude/projects", workdir.replaceAll(/[^a-zA-Z0-9]/g, "-"));
  for (const folder of [at("data"), workdir, inbox]) NodeFS.mkdirSync(folder, { recursive: true });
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
  put("gateway-route-settings.json", { autoSendSeconds });
}

/** The subjects of the messages that went out. */
export const sent = (engine: SandboxEngine) => {
  const file = NodePath.join(engine.dir, "sent.log");
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim().split("\n") : [];
};
export const card = (page: Page) =>
  page.getByRole("dialog", { name: "Lead wants to send to robin" });
/** Over a dialog that leaves the card no room, the settings too, it is folded: only Hold and this. */
export const show = (page: Page) => page.getByRole("button", { name: "Show", exact: true });

/**
 * Puts messages in the outbox and starts the engine on them, so their countdown begins now.
 * Returns that moment.
 */
export async function waiting(engine: SandboxEngine, subjects = ["Late invoices"]) {
  await engine.stop();
  const createdAt = Date.now();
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
        createdAt,
        status: "pending",
      })),
    ),
  );
  await engine.start();
  await engine.json("/gateway/status");
  return createdAt;
}
