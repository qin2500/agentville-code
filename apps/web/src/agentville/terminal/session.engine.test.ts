/**
 * The terminal session against a real (throwaway) engine: ports of Agentville's
 * `e2e/term.spec.mjs` and `e2e/term-feel.spec.mjs` connection checks. The engine runs the fixture
 * home's fake `claude`, which echoes each line as "echo: <line>". Never port 5275.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import { TerminalSession, type TerminalSessionState } from "./session";
import { devEngineTransport, startDevEngine, type DevEngine } from "./testing/devEngine";

let engine: DevEngine;
let job: string;
let short: string;

beforeAll(async () => {
  engine = await startDevEngine();
  job = `claude-code:${engine.ids.leadBlocked}`;
  short = engine.ids.leadBlocked!.slice(0, 8);
});

afterAll(async () => {
  await engine?.dispose();
});

const open: TerminalSession[] = [];
afterEach(async () => {
  for (const session of open.splice(0)) session.dispose();
  await engine.request(`/term/${encodeURIComponent(job)}`, { method: "DELETE" });
});

/** A session with a text sink: what the screen got, snapshot and output alike. */
function session(transport = devEngineTransport(engine)) {
  const screen = { text: "", resets: [] as string[] };
  const s = new TerminalSession({ agentId: job, transport: transport.transport });
  s.bindSink({
    reset: (data) => {
      screen.resets.push(data);
      screen.text = data;
    },
    write: (data) => (screen.text += data),
  });
  s.setVisible(true);
  s.setSize(100, 30);
  open.push(s);
  return { s, screen, ...transport };
}

/** Waits for a milestone the engine or the session reports; the project timeout is the ceiling. */
const until = (check: () => boolean, ms = 10_000, label = "condition") =>
  expect.poll(check, { timeout: ms, message: `waiting for ${label}` }).toBe(true);
const status = (s: TerminalSession) => s.getState().status.kind;
const attachStarts = () =>
  engine.events().filter((e) => e.event === "start" && e.argv.join(" ") === `attach ${short}`)
    .length;
/** Attached, and the fake CLI's prompt is on screen (its "start" event is logged by then). */
const ready = async (s: TerminalSession, screen: { text: string }) => {
  await until(() => s.getState().live, 10_000, "live");
  await until(() => screen.text.includes("fake-claude>"), 10_000, "prompt");
};
const typeLine = (s: TerminalSession, text: string) => s.input(`${text}\r`);
const running = async () =>
  ((await (await engine.request("/agents")).json()) as { term: { running: string[] } }).term
    .running;

describe("engine terminal session", () => {
  it("attaches to the agent's own command and typing reaches the PTY", async () => {
    const { s, screen } = session();
    const before = attachStarts();
    await s.start();
    await ready(s, screen);
    expect(status(s)).toBe("attached");
    expect(s.getState().kind).toBe("attach");
    await until(() => screen.text.includes("fake-claude>"), 5000, "prompt");
    typeLine(s, "hello village");
    await until(() => screen.text.includes("echo: hello village"), 5000, "echo");
    expect(attachStarts()).toBe(before + 1);
    expect(await running()).toContain(job);
  });

  it("a re-attach gets a snapshot of the screen, never a second process", async () => {
    const first = session();
    await first.s.start();
    await ready(first.s, first.screen);
    typeLine(first.s, "before detach");
    await until(() => first.screen.text.includes("echo: before detach"));
    const starts = attachStarts();
    first.s.dispose(); // the page let go; the PTY lives on

    const second = session();
    await second.s.start();
    await until(() => second.s.getState().live, 10_000, "live");
    expect(second.screen.resets).toHaveLength(1);
    expect(second.screen.resets[0]).toContain("echo: before detach");
    expect(attachStarts()).toBe(starts);
    // The snapshot is followed by a repaint at our size.
    expect(second.last().sent).toContainEqual({
      type: "resize",
      cols: 100,
      rows: 30,
      repaint: true,
    });
  });

  it("a socket that drops reconnects by itself to the same PTY; typing works again", async () => {
    const { s, screen, last, sockets } = session();
    await s.start();
    await ready(s, screen);
    typeLine(s, "before the drop");
    await until(() => screen.text.includes("echo: before the drop"));
    const starts = attachStarts();
    last().kill(); // a server restart, sleep or network blip
    await until(() => sockets.length === 2 && s.getState().live, 10_000, "re-attached");
    expect(s.getState().notice).toBeNull();
    expect(screen.text).toContain("echo: before the drop"); // the snapshot of the same PTY
    typeLine(s, "after the drop");
    await until(() => screen.text.includes("echo: after the drop"));
    expect(attachStarts()).toBe(starts);
  });

  it("after sleep, a socket that looks open but is dead is replaced on wake", async () => {
    const { s, screen, last, sockets } = session();
    await s.start();
    await ready(s, screen);
    last().frozen = true; // no pong will come
    s.wake();
    await until(() => sockets.length === 2 && s.getState().live, 10_000, "replaced");
    typeLine(s, "awake");
    await until(() => screen.text.includes("echo: awake"));
  });

  it("keys typed while the snapshot is on its way are held and sent once live", async () => {
    const transport = devEngineTransport(engine);
    transport.delaySnapshotMs = 1200; // as a busy server does
    const { s, screen } = session(transport);
    await s.start();
    await until(() => status(s) === "attached", 5000, "attached");
    expect(s.getState().live).toBe(false);
    typeLine(s, "early keys");
    await until(() => s.getState().live, 5000, "live");
    await until(() => screen.text.includes("echo: early keys"), 5000, "held keys");
    expect(s.getState().notice).toBeNull();
  });

  it("typing while disconnected is not sent, and says so; never replayed later", async () => {
    const control = devEngineTransport(engine);
    const { s, screen, last } = session(control);
    await s.start();
    await ready(s, screen);
    control.failOpens = true;
    last().kill();
    await until(() => status(s) === "reconnecting", 5000, "reconnecting");
    typeLine(s, "lost keys");
    expect(s.getState().notice).toEqual({ kind: "dropped", reason: "reconnecting" });
    control.failOpens = false;
    await until(() => s.getState().live, 15_000, "back");
    expect(s.getState().notice).toBeNull();
    typeLine(s, "found keys");
    await until(() => screen.text.includes("echo: found keys"));
    expect(screen.text).not.toContain("lost keys");
  });

  it("a session that ended while the page was away stays ended", async () => {
    const control = devEngineTransport(engine);
    const { s, screen, last } = session(control);
    await s.start();
    await ready(s, screen);
    const starts = attachStarts();
    control.failOpens = true;
    last().kill();
    await until(() => status(s) === "reconnecting");
    await engine.request(`/term/${encodeURIComponent(job)}`, { method: "DELETE" });
    control.failOpens = false;
    await until(() => status(s) === "ended", 10_000, "ended");
    expect(s.getState().status).toEqual({ kind: "ended", why: "stop" });
    const opens = control.opens;
    s.wake(); // coming back to the page does not start it again
    expect(await running()).not.toContain(job);
    expect(control.opens).toBe(opens);
    expect(attachStarts()).toBe(starts);
  });

  it("an exit shows Start again; typing starts it again and sends what was typed", async () => {
    const { s, screen } = session();
    await s.start();
    await ready(s, screen);
    const starts = attachStarts();
    typeLine(s, "exit");
    await until(() => status(s) === "exited", 5000, "exited");
    expect(s.getState().status).toEqual({ kind: "exited", code: 7, signal: null, why: null });
    s.wake(); // coming back to the page does not restart it
    expect(await running()).not.toContain(job);
    expect(attachStarts()).toBe(starts);
    typeLine(s, "back again");
    expect(s.getState().notice).toEqual({ kind: "starting-again" });
    await until(() => screen.text.includes("echo: back again"), 10_000, "typed after start");
    expect(attachStarts()).toBe(starts + 1);
    expect(s.getState().notice).toBeNull();
  });

  it("Stop ends the PTY (DELETE); the engine no longer lists it", async () => {
    const { s, screen } = session();
    await s.start();
    await ready(s, screen);
    expect(await s.stop()).toEqual({ _tag: "Stopped" });
    await until(() => status(s) === "exited", 10_000, "exit");
    expect(await running()).not.toContain(job);
  });

  it("no size below the minimum, and none while hidden, reaches the PTY", async () => {
    const { s, screen, last } = session();
    await s.start();
    await ready(s, screen);
    const sent = () => last().sent.filter((m) => (m as { type: string }).type === "resize");
    const before = sent().length;
    s.setSize(5, 2);
    s.setSize(19, 40);
    s.setVisible(false);
    s.setSize(120, 40);
    expect(sent()).toHaveLength(before);
    s.setVisible(true);
    expect(sent().at(-1)).toEqual({ type: "resize", cols: 120, rows: 40 });
  });

  it("a clean attach exit (the job respawned) attaches again once the job is back", async () => {
    const { s, screen } = session();
    await s.start();
    await ready(s, screen);
    const starts = attachStarts();
    s.input("\x03");
    await until(() => screen.text.includes("press Ctrl-C again"), 5000, "first Ctrl-C");
    s.input("\x03"); // the fake's attach client leaves with code 0, as one does on a respawn
    await until(() => status(s) === "respawning", 5000, "respawning");
    await until(() => s.getState().live, 10_000, "attached again");
    await until(() => attachStarts() === starts + 1, 5000, "a fresh attach");
    typeLine(s, "respawned");
    await until(() => screen.text.includes("echo: respawned"));
  });

  it("a server restart: says so, reconnects by itself, and typing reaches a fresh attach", async () => {
    const { s, screen } = session();
    await s.start();
    await ready(s, screen);
    const changes: TerminalSessionState[] = [];
    const stop = s.subscribe(() => changes.push(s.getState()));
    await engine.stop();
    await until(() => changes.some((c) => c.status.kind === "reconnecting" && c.status.restarting));
    await engine.restart();
    await until(() => s.getState().live, 10_000, "re-attached after restart");
    stop();
    typeLine(s, "after restart");
    await until(() => screen.text.includes("echo: after restart"));
    const events = engine.events().filter((e) => e.argv.join(" ") === `attach ${short}`);
    const alive =
      events.filter((e) => e.event === "start").length -
      events.filter((e) => e.event === "exit").length;
    expect(alive).toBe(1);
  });
});
