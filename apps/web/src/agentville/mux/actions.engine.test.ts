/**
 * Pop-out, plain panes and observers against a throwaway engine (never port 5275). Its terminal
 * app is the fixture's fake `kitty`, which only records what it was asked to open: no window ever
 * opens. A layout pop-out needs Ghostty, so here it is refused before anything ends.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import { TerminalSession } from "../terminal/session";
import { devEngineTransport, startDevEngine, type DevEngine } from "../terminal/testing/devEngine";
import { createEngineActions, type EngineActions } from "./actions";

let engine: DevEngine;
let actions: EngineActions;
let job: string;
let short: string;

beforeAll(async () => {
  engine = await startDevEngine();
  job = `claude-code:${engine.ids.leadBlocked}`;
  short = engine.ids.leadBlocked!.slice(0, 8);
  actions = createEngineActions({
    httpBase: `${engine.url}/api`,
    // The proxy adds X-Agentville-UI to the observer route only; this stands in for it.
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        headers: {
          origin: engine.url,
          ...(input.endsWith("/observer") ? { "x-agentville-ui": "1" } : {}),
          ...(init?.headers as Record<string, string> | undefined),
        },
      }),
  });
});

afterAll(async () => {
  await engine?.dispose();
});

const open: TerminalSession[] = [];
afterEach(async () => {
  for (const session of open.splice(0)) session.dispose();
  await engine.request(`/term/${encodeURIComponent(job)}`, { method: "DELETE" });
});

/** A live session on `id`, with what its screen got. */
async function attach(id: string) {
  const screen = { text: "" };
  const s = new TerminalSession({ agentId: id, transport: devEngineTransport(engine).transport });
  s.bindSink({
    reset: (data) => (screen.text = data),
    write: (data) => (screen.text += data),
  });
  s.setVisible(true);
  s.setSize(100, 30);
  open.push(s);
  await s.start();
  await expect.poll(() => s.getState().live, { timeout: 10_000 }).toBe(true);
  return { s, screen };
}

const running = async () =>
  ((await (await engine.request("/agents")).json()) as { term: { running: string[] } }).term
    .running;

describe("engine terminal actions", () => {
  it("pop out one pane: the embedded PTY ends first, then the terminal app gets the same command", async () => {
    const { s, screen } = await attach(job);
    // The fake attach client is ready (its hang-up handling installed) once it prints its prompt.
    await expect.poll(() => screen.text, { timeout: 10_000 }).toContain("fake-claude>");
    const before = engine.opened().length;
    const outcome = await actions.popout(job);
    expect(outcome).toEqual({ _tag: "Done", value: { ok: true, terminal: "kitty", closed: true } });
    const opened = engine.opened().slice(before);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.argv.join(" ")).toContain(`attach ${short}`);
    await expect.poll(() => s.getState().status.kind, { timeout: 10_000 }).toMatch(/exited|ended/);
    expect(s.getState().status).toMatchObject({ why: "popout" });
    expect(await running()).not.toContain(job);
  });

  it("pop out a layout without Ghostty: refused before anything ends, nothing opens", async () => {
    const { s } = await attach(job);
    const before = engine.opened().length;
    const outcome = await actions.popoutLayout({
      layout: {
        dir: "row",
        ratio: 0.5,
        a: { id: job },
        b: { id: `claude-code:${engine.ids.closed}` },
      },
      focus: job,
      cell: { w: 8, h: 17 },
      size: { w: 1000, h: 600 },
    });
    expect(outcome).toMatchObject({
      _tag: "Refused",
      status: 501,
      error: "Popping out a split layout needs Ghostty",
    });
    expect(engine.opened()).toHaveLength(before);
    expect(s.getState().live).toBe(true);
    expect(await running()).toContain(job);
  });

  it("+ Terminal: the engine makes a login-shell pane (a plain id, never an agent)", async () => {
    // Under test the engine runs only the fake CLIs, so the shell itself is not attached here.
    const outcome = await actions.openPlain("shell");
    if (outcome._tag !== "Done") throw new Error(`refused: ${JSON.stringify(outcome)}`);
    expect(outcome.value.id.startsWith("shell:")).toBe(true);
    expect(outcome.value.kind).toBe("shell");
  });

  it("+ Claude: an interactive claude in a plain pane attaches and takes keys like any terminal", async () => {
    const outcome = await actions.openPlain("claude");
    if (outcome._tag !== "Done") throw new Error(`refused: ${JSON.stringify(outcome)}`);
    const { id } = outcome.value;
    const { s, screen } = await attach(id);
    expect(s.getState().kind).toBe("shell");
    await expect.poll(() => screen.text, { timeout: 10_000 }).toContain("fake-claude>");
    // While it runs the engine lists it as a plain pane, with no agent linked yet.
    type Listing = {
      agents: Array<{ id: string }>;
      term: { plain: Array<{ id: string; kind: string; agentId: string | null }> };
    };
    const listing = async () => (await (await engine.request("/agents")).json()) as Listing;
    await expect
      .poll(async () => (await listing()).term.plain.find((entry) => entry.id === id), {
        timeout: 10_000,
      })
      .toMatchObject({ kind: "claude", agentId: null });
    expect((await listing()).agents.some((agent) => agent.id === id)).toBe(false);
    s.input("plain pane\r");
    await expect.poll(() => screen.text, { timeout: 10_000 }).toContain("echo: plain pane");
    // Its × ends it, as closing a window would.
    await actions.end(id);
    await expect.poll(() => s.getState().status.kind, { timeout: 10_000 }).toMatch(/exited|ended/);
  });

  it("+ Terminal refuses a folder the engine does not offer", async () => {
    const outcome = await createEngineActions({
      httpBase: `${engine.url}/api`,
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          body: JSON.stringify({ kind: "shell", cwd: "/" }),
          headers: { origin: engine.url, "content-type": "application/json" },
        }),
    }).openPlain("shell");
    expect(outcome).toMatchObject({
      _tag: "Refused",
      status: 400,
      error: "Pick your home folder or one of the listed projects",
    });
  });

  it("Observe: a read-only side Claude in a plain pane, refused without the page's header", async () => {
    const refused = await createEngineActions({
      httpBase: `${engine.url}/api`,
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          headers: { origin: engine.url, ...(init?.headers as Record<string, string>) },
        }),
    }).openObserver(job);
    expect(refused).toMatchObject({ _tag: "Refused", status: 403 });
    const outcome = await actions.openObserver(job);
    if (outcome._tag !== "Done") throw new Error(`refused: ${JSON.stringify(outcome)}`);
    expect(outcome.value.target).toBe(job);
    expect(outcome.value.id.startsWith("shell:")).toBe(true);
    expect(outcome.value.name).toMatch(/^Observer · /);
    // It stays in Agentville: an observer never pops out.
    expect(await actions.popout(outcome.value.id)).toMatchObject({ _tag: "Refused", status: 409 });
    await actions.end(outcome.value.id);
  });
});
