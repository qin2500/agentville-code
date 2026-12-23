/**
 * Messaging and restore against a throwaway engine (never port 5275). Every inbox is a unix socket
 * this test listens on, a receipt is the line this test appends to a fixture transcript, and
 * `claude` is the engine's own fake. No real session is reachable.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test beside a non-Effect engine.
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { startDevEngine, type DevEngine } from "../terminal/testing/devEngine";

const isWindows = NodeOS.type() === "Windows_NT";
const fakeRestartable = NodeURL.fileURLToPath(
  new URL(
    "../../../../../packages/agentville-engine/upstream/test/fixtures/bin/claude-bg",
    import.meta.url,
  ),
);
const BOOT = Date.parse("2026-11-01T08:00:00Z");

interface Rig {
  readonly engine: DevEngine;
  readonly sockets: string;
  /** Message contents each inbox received, by fixture key. */
  readonly frames: Record<string, string[]>;
  readonly get: <T>(path: string) => Promise<T>;
  readonly post: (path: string, body: unknown) => Promise<Response>;
  /** An inbox for a fixture agent. `ack` records the receipt Claude Code would write. */
  readonly inbox: (key: string, ack: boolean, file?: string) => Promise<void>;
  readonly dispose: () => Promise<void>;
}

async function rig(extra: Record<string, string> = {}): Promise<Rig> {
  // Short: unix socket paths are limited to about 104 bytes.
  const sockets = NodeFS.realpathSync(NodeFS.mkdtempSync("/tmp/avf-"));
  const engine = await startDevEngine({ AGENTVILLE_FLEET_SOCKET_ROOT: sockets, ...extra });
  const home = engine.env.AGENTVILLE_CLAUDE_HOME!;
  const servers: NodeNet.Server[] = [];
  const frames: Record<string, string[]> = {};
  const transcript = (sid: string) =>
    NodeFS.readdirSync(NodePath.join(home, "projects"))
      .map((dir) => NodePath.join(home, "projects", dir, `${sid}.jsonl`))
      .find((file) => NodeFS.existsSync(file))!;
  return {
    engine,
    sockets,
    frames,
    get: async <T>(path: string) => (await (await engine.request(path)).json()) as T,
    post: (path, body) =>
      engine.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    inbox: (key, ack, file) => {
      const sid = engine.ids[key]!;
      const socket = NodePath.join(sockets, file ?? `${key}.sock`);
      frames[key] = [];
      const server = NodeNet.createServer((connection) => {
        let buffer = "";
        connection.on("data", (chunk) => (buffer += String(chunk)));
        connection.on("end", () => {
          for (const line of buffer.split("\n").filter(Boolean)) {
            const frame = JSON.parse(line) as { msg_id: string; message: { content: string } };
            frames[key]!.push(frame.message.content);
            if (ack)
              NodeFS.appendFileSync(
                transcript(sid),
                `${JSON.stringify({ type: "user", timestamp: "2026-11-01T09:00:00.000Z", origin: { kind: "peer", msg_id: frame.msg_id } })}\n`,
              );
          }
        });
      });
      servers.push(server);
      if (!file)
        NodeFS.writeFileSync(
          NodePath.join(home, "sessions", `${sid.slice(0, 8)}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: sid,
            kind: "bg",
            status: "idle",
            messagingSocketPath: socket,
            peerProtocol: 1,
          }),
        );
      return new Promise<void>((resolve) => server.listen(socket, resolve));
    },
    dispose: async () => {
      await engine.dispose();
      for (const server of servers) server.close();
      NodeFS.rmSync(sockets, { recursive: true, force: true });
    },
  };
}

const agent = (r: Rig, key: string) => `claude-code:${r.engine.ids[key]}`;
const framed = (text: string) =>
  `<cross-session-message from-name="Agentville">\n${text}\n</cross-session-message>`;

describe.skipIf(isWindows)("messages", () => {
  let r: Rig;
  beforeAll(async () => {
    r = await rig();
    await r.inbox("soloTurn", true);
    await r.inbox("boss", false);
    await r.inbox("soloError", true);
    // The engine lists sessions on its own schedule: wait until it has seen all three inboxes.
    const ids = ["soloTurn", "boss", "soloError"].map((key) => agent(r, key));
    await vi.waitFor(
      async () =>
        expect((await r.post("/broadcast/preview", { ids, text: "Ready?" })).status).toBe(200),
      { timeout: 20_000, interval: 500 },
    );
  });
  afterAll(() => r?.dispose());

  it("[parity:B16] previews the exact frame, delivers once with a receipt, and the token is spent", async () => {
    const preview = (await (
      await r.post("/message/preview", { id: agent(r, "soloTurn"), text: "Status?" })
    ).json()) as { sent: string; confirm: string };
    expect(preview.sent).toBe(framed("Status?"));
    expect(r.frames.soloTurn).toEqual([]);
    const sent = await r.post("/message/send", { confirm: preview.confirm });
    expect(await sent.json()).toMatchObject({ status: "delivered" });
    expect(r.frames.soloTurn).toEqual([framed("Status?")]);
    expect((await r.post("/message/send", { confirm: preview.confirm })).status).toBe(409);
    expect(r.frames.soloTurn).toHaveLength(1);
  });

  it("[parity:B17] reports each recipient: delivered, unconfirmed and failed, then a summary", async () => {
    const ids = ["soloTurn", "boss", "soloError"].map((key) => agent(r, key)).toSorted();
    const preview = (await (
      await r.post("/broadcast/preview", { ids, text: "All hands" })
    ).json()) as { confirm: string; sent: string; count: number };
    expect(preview).toMatchObject({ count: 3, sent: framed("All hands") });
    const changed = await r.post("/broadcast/send", {
      confirm: preview.confirm,
      ids: ids.slice(1),
      text: "All hands",
    });
    expect(changed.status).toBe(409);
    const again = (await (
      await r.post("/broadcast/preview", { ids, text: "All hands" })
    ).json()) as { confirm: string };
    // One session goes away between the review and the send: that delivery alone fails.
    NodeFS.rmSync(NodePath.join(r.sockets, "soloError.sock"));
    const response = await r.post("/broadcast/send", {
      confirm: again.confirm,
      ids,
      text: "All hands",
    });
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { id?: string; status?: string; summary?: object });
    const final = Object.fromEntries(
      events.filter((e) => e.id && e.status !== "sent").map((e) => [e.id, e.status]),
    );
    expect(final).toEqual({
      [agent(r, "soloTurn")]: "delivered",
      [agent(r, "boss")]: "sent-unconfirmed",
      [agent(r, "soloError")]: "failed",
    });
    expect(events.at(-1)?.summary).toMatchObject({
      total: 3,
      delivered: 1,
      sent: 1,
      failed: 1,
    });
    expect(r.frames.soloTurn!.at(-1)).toBe(framed("All hands"));
    expect(r.frames.boss).toEqual([framed("All hands")]);
  });

  it("[parity:B17] refuses a 51st recipient", async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `claude-code:fake-${i}`);
    const over = await r.post("/broadcast/preview", { ids, text: "x" });
    expect(over.status).toBe(400);
    expect(await over.json()).toMatchObject({
      error: expect.stringContaining("at most 50 agents; this one has 51"),
      max: 50,
    });
    // Fifty passes the limit and is then refused only because these agents do not exist.
    expect((await r.post("/broadcast/preview", { ids: ids.slice(1), text: "x" })).status).toBe(409);
  });

  it("[parity:B18] prep, resume and continue send each target its own message", async () => {
    type Plan = {
      confirm: string;
      targets: { id: string; text: string; problem: string }[];
    };
    const send = async (action: string, key: string) => {
      const plan = await r.get<Plan>(`/fleet/preview?action=${action}`);
      const target = plan.targets.find((t) => t.id === agent(r, key))!;
      expect(target.problem).toBe("");
      const out = (await (
        await r.post("/fleet/send", { action, confirm: plan.confirm, ids: [target.id] })
      ).json()) as { results: { id: string; status: string }[] };
      expect(out.results).toEqual([expect.objectContaining({ status: "delivered" })]);
      expect(r.frames[key]!.at(-1)).toBe(framed(target.text));
      return target.text;
    };
    await send("offline", "soloTurn");
    const fleet = async () =>
      (await r.get<{ fleet: { pending: { kind: string; ids: string[] } | null } }>("/agents"))
        .fleet;
    expect((await fleet()).pending).toMatchObject({
      kind: "offline",
      ids: [agent(r, "soloTurn")],
    });
    await send("resume", "soloTurn");
    expect((await fleet()).pending).toBeNull();
    await r.inbox("soloError", true);
    expect(await send("continue", "soloError")).toBe("continue");
  });
});

describe.skipIf(isWindows)("restore after a crash", () => {
  let r: Rig;
  beforeAll(async () => {
    r = await rig({ AGENTVILLE_BOOT_TIME: String(BOOT), AGENTVILLE_RESTORE_WAIT_MS: "5000" });
    r.engine.env.AGENTVILLE_CLAUDE_BIN = fakeRestartable;
    await r.engine.stop();
    await r.engine.restart();
  });
  afterAll(() => r?.dispose());

  it("[parity:B19] offers the lost jobs after a reboot, respawns them and messages the crown", async () => {
    type Lost = {
      crashBoot: number | null;
      jobs: { id: string; name: string; crown: boolean }[];
    };
    const home = r.engine.env.AGENTVILLE_CLAUDE_HOME!;
    const keys = ["boss", "leadBuilding", "leadBlocked", "leadCi"];
    const short = (key: string) => r.engine.ids[key]!.slice(0, 8);
    // This scan records what is running before the crash.
    await r.get("/agents");
    expect((await r.get<Lost>("/restore")).jobs).toEqual([]);

    // The crash: every job's process is gone and the machine has booted again.
    await r.engine.stop();
    for (const key of keys)
      NodeFS.rmSync(NodePath.join(home, "sessions", `${short(key)}.json`), { force: true });
    r.engine.env.AGENTVILLE_BOOT_TIME = String(BOOT + 86_400_000);
    // The crown's revived session listens here.
    await r.inbox("boss", true, `${short("boss")}.sock`);
    await r.engine.restart();

    const lost = await r.get<Lost>("/restore");
    expect(lost.crashBoot).toBeTruthy();
    expect(lost.jobs.map((job) => job.id).toSorted()).toEqual(
      keys.map((key) => agent(r, key)).toSorted(),
    );
    const summary = async () =>
      (await r.get<{ fleet: { restore: { lost: number } } }>("/agents")).fleet.restore;
    expect((await summary()).lost).toBe(4);

    const preview = (await (
      await r.post("/restore/preview", { ids: lost.jobs.map((job) => job.id) })
    ).json()) as {
      confirm: string;
      jobs: { command: string }[];
      message: { to: string[]; text: string };
    };
    expect(preview.jobs.map((job) => job.command).join("\n")).toContain(`respawn ${short("boss")}`);
    expect(preview.message.to).toEqual([agent(r, "boss")]);

    const out = (await (await r.post("/restore/run", { confirm: preview.confirm })).json()) as {
      results: { status: string }[];
      messages: { id: string; status: string }[];
    };
    expect(out.results.map((x) => x.status)).toEqual(Array(4).fill("restored"));
    expect(out.messages).toEqual([
      expect.objectContaining({ id: agent(r, "boss"), status: "delivered" }),
    ]);
    expect(r.frames.boss).toEqual([framed(preview.message.text)]);
    const respawned = r.engine
      .events()
      .map((event) => event.argv)
      .filter((argv) => argv[0] === "respawn")
      .map((argv) => argv[1]);
    expect(respawned.toSorted()).toEqual(keys.map(short).toSorted());
    expect((await r.get<Lost>("/restore")).jobs).toEqual([]);
  });
});
