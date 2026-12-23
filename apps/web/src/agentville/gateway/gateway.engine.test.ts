/**
 * The gateway on a throwaway engine (never port 5275): its own HOME, a launcher that only records
 * what it was started with, and no sender, so nothing can leave this machine.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test beside a non-Effect engine.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { TerminalSession } from "../terminal/session";
import { devEngineTransport, startDevEngine, type DevEngine } from "../terminal/testing/devEngine";

const isWindows = NodeOS.type() === "Windows_NT";
const tool = NodeURL.fileURLToPath(
  new URL("../../../../../packages/agentville-engine/upstream/tools/gateway.mjs", import.meta.url),
);
const run = NodeUtil.promisify(NodeChildProcess.execFile);
let engine: DevEngine;
let home: string;

beforeAll(async () => {
  engine = await startDevEngine();
  const data = engine.env.AGENTVILLE_DATA_DIR!;
  home = NodePath.join(data, "gateway-home");
  const workdir = NodePath.join(home, "work");
  NodeFS.mkdirSync(workdir, { recursive: true });
  const launcher = NodePath.join(data, "gateway-claude");
  NodeFS.writeFileSync(
    launcher,
    `#!/bin/sh\nprintf '%s\\n' "$HOME" "$PWD" "$*" > '${NodePath.join(data, "started")}'\necho gateway-ready\nexec /bin/cat\n`,
    { mode: 0o755 },
  );
  NodeFS.writeFileSync(
    NodePath.join(data, "gateway.json"),
    JSON.stringify({ name: "Example gateway", home, workdir, claude: launcher, keepAlive: false }),
  );
  // Under test the engine's terminal runs only programs in this folder.
  engine.env.AGENTVILLE_FAKE_BIN = data;
  await engine.stop();
  await engine.restart();
});
afterAll(() => engine?.dispose());

const post = (path: string, body: unknown, ui = false) =>
  engine.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(ui ? { "x-agentville-ui": "1" } : {}) },
    body: JSON.stringify(body),
  });

describe.skipIf(isWindows)("gateway", () => {
  it("[parity:H1] opens its terminal with its own HOME and folder, only for the page", async () => {
    expect(await (await engine.request("/gateway/status")).json()).toMatchObject({
      configured: true,
      name: "Example gateway",
      live: false,
    });
    expect((await post("/gateway/terminal", {})).status).toBe(403);
    const opened = await post("/gateway/terminal", {}, true);
    expect(opened.status).toBe(200);
    const { id } = (await opened.json()) as { id: string };
    const screen = { text: "" };
    const session = new TerminalSession({
      agentId: id,
      transport: devEngineTransport(engine).transport,
    });
    session.bindSink({
      reset: (data) => (screen.text = data),
      write: (data) => (screen.text += data),
    });
    session.setVisible(true);
    session.setSize(100, 30);
    await session.start();
    await expect.poll(() => screen.text, { timeout: 10_000 }).toContain("gateway-ready");
    const [startedHome, cwd, args] = NodeFS.readFileSync(
      NodePath.join(engine.env.AGENTVILLE_DATA_DIR!, "started"),
      "utf8",
    ).split("\n");
    expect(startedHome).toBe(home);
    expect(startedHome).not.toBe(engine.env.HOME);
    expect(cwd).toBe(NodePath.join(home, "work"));
    expect(args).toBe("-n Example gateway");
    // It runs with its own settings, so it never pops out into the user's terminal.
    expect((await post(`/term/${encodeURIComponent(id)}/popout`, {})).status).toBe(409);
    session.dispose();
    await engine.request(`/term/${encodeURIComponent(id)}`, { method: "DELETE" });
  });

  it("[parity:H5] refuses a note that the owner approved or an agent sent the message", async () => {
    const send = async (body: string) => {
      const response = await post("/gateway/outbox", {
        session: engine.ids.boss,
        kind: "ask",
        to: "Robin",
        body,
      });
      const { error } = (await response.json()) as { error?: string };
      return { code: response.status, error };
    };
    for (const text of [
      "Sent by my agent, with my OK. The build is green.",
      "SENT BY MY ASSISTANT: the build is green.",
      "Written via my gateway.",
      "Drafted by Sam's bot. The build is green.",
      "Posted through the owner's agent.",
      "The build is green (with his approval).",
      "Sending with the owner’s sign-off.",
      "With their go-ahead, here is the plan.",
      "I okayed this message.",
      "He approved this one.",
      "I approved it before it was sent.",
      "Sam's gateway here.",
      "My agent here, checking in.",
      "This is Robin's AI.",
      "This reply came through Sam's gateway.",
      "Writing on Sam's behalf.",
    ]) {
      const refused = await send(text);
      expect(refused.code, text).toBe(400);
      expect(refused.error, text).toContain("Leave out the note");
    }
    for (const text of [
      "Could you hold off merging until #42 lands?",
      "Robin approved the PR yesterday, so it is merged.",
      "I approved it in review; CI is green.",
      "Please approve the invoice when you can.",
      "The agent picker now shows the agents you use first.",
      "Did the gateway get my last message?",
      "Our assistant coach is here on Friday.",
      "This message is about the release schedule.",
    ]) {
      expect((await send(text)).code, text).toBe(200);
    }
    // The agents' own command line gets the same refusal.
    const cli = run(process.execPath, [tool, "send", "Robin", "Sent by my agent."], {
      env: {
        PATH: engine.env.PATH!,
        AGENTVILLE_PORT: String(engine.port),
        CLAUDE_CODE_SESSION_ID: engine.ids.boss!,
      },
    });
    await expect(cli).rejects.toMatchObject({
      stdout: expect.stringContaining("Leave out the note"),
    });
    const queued = (await (
      await engine.request("/gateway/outbox", { headers: { "x-agentville-ui": "1" } })
    ).json()) as { items: unknown[] };
    expect(queued.items).toHaveLength(8);
  });
});
