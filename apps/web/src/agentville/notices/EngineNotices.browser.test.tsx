/** The village's warnings and announcements, for someone on another page. */
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { engine, later, open, refusedBy, START } from "../../../test/agentville/engineNotices";
import { replaySnapshot } from "../village/replay.fixture";

// First, because the store keeps the last answer: no engine has answered yet.
it("an engine that waits says so before its first answer, another program on its port doesn't", async () => {
  using state = engine();
  state.down = "refuses";
  state.status = {
    engine: null,
    health: "refused",
    portHolder: { port: 5275, name: "python3", pid: 42 },
  };
  await using _screen = await open();
  await later(60);
  expect(page.getByText("Another program has port 5275", { exact: false }).elements()).toEqual([]);
  state.status = refusedBy("locked", { pid: 99, owner: "agentville" });
  await later(6);
  await expect
    .element(page.getByText("Another Agentville engine is already running (process 99)."))
    .toBeVisible();
  expect(page.getByText("The engine's own words", { exact: false }).elements()).toEqual([]);
});

it("[parity:F19] agents paused for lack of usage are named on every page but the village, until they resume", async () => {
  using state = engine();
  state.pause = { enabled: true, state: "paused", until: null, agents: [{}, {}] };
  await using screen = await open();
  const warning = page.getByText("All accounts are out of usage. 2 agents paused.", {
    exact: false,
  });
  await expect.element(warning).toBeVisible();
  await screen.go("/village");
  await expect.element(warning).not.toBeInTheDocument();
  await screen.go("/usage");
  await expect.element(warning).toBeVisible();
  state.pause = { enabled: true, state: "idle", until: null, agents: [] };
  await later(61);
  await expect.element(warning).not.toBeInTheDocument();
});

it("[parity:F9] a switch that can't be made warns on another page, and stays closed once closed", async () => {
  using state = engine();
  state.autoSwitch.blocked = { reason: "none", why: "its login expired" };
  await using screen = await open();
  const warning = page.getByText("Auto-switch can't move: its login expired");
  await expect.element(warning).toBeVisible();
  await page.getByRole("button", { name: /close|dismiss/i }).click();
  await expect.element(warning).not.toBeInTheDocument();
  await later(30);
  await screen.go("/village");
  await screen.go("/settings/general");
  await expect.element(warning).not.toBeInTheDocument();
  state.autoSwitch.blocked = { reason: "none", why: "no account has room" };
  await later(16);
  await expect.element(page.getByText("Auto-switch can't move: no account has room")).toBeVisible();
});

it("[parity:F9] an automatic switch is announced once, on whatever page", async () => {
  using state = engine();
  await using screen = await open();
  const last = { at: START + 1, fromLabel: "Main", toLabel: "Side", to: "b", why: "weekly" };
  state.autoSwitch.last = last;
  await later(16);
  const toast = page.getByText("Switched automatically to Side");
  await expect.element(toast).toBeVisible();
  await screen.go("/village");
  await later(16);
  expect(toast.elements()).toHaveLength(1);
});

it("[parity:B19] agents that ran before a restart are offered on another page", async () => {
  using state = engine();
  const restore = { lost: 2, sessions: 1, at: START, boot: START, dismissed: false };
  state.snapshot = { fleet: { mode: "send", blocked: "", last: null, pending: null, restore } };
  await using _screen = await open();
  await expect.element(page.getByText("Your Mac restarted: 3 agents were running.")).toBeVisible();
  await page.getByRole("button", { name: "Village" }).click();
  await expect
    .element(page.getByText("Your Mac restarted: 3 agents were running."))
    .not.toBeInTheDocument();
});

it("an engine that stops answering is reported once, and not for a short restart", async () => {
  using state = engine();
  await using _screen = await open();
  await later(3);
  const warning = page.getByText("Can't reach the Agentville engine. Retrying…");
  state.down = "refuses";
  await later(7);
  await expect.element(warning).not.toBeInTheDocument();
  await later(30);
  await expect.element(warning).toBeVisible();
  state.down = null;
  await later(60);
  await expect.element(warning).not.toBeInTheDocument();
});

it("says why the engine doesn't run, comes back for another reason and goes when it answers", async () => {
  using state = engine();
  await using _screen = await open();
  await later(3);
  state.down = "refuses";
  state.status = {
    engine: null,
    health: "refused",
    portHolder: { port: 5275, name: "python3", pid: 42 },
  };
  const taken = page.getByText("Another program has port 5275, which the Agentville engine needs.");
  // Our own engine may still be starting.
  await later(25);
  expect(taken.elements()).toEqual([]);
  await later(15);
  await expect.element(taken).toBeVisible();
  await expect
    .element(page.getByText("Quit python3 (process 42). The engine then starts by itself."))
    .toBeVisible();
  await page.getByRole("button", { name: /close|dismiss/i }).click();
  await later(35);
  await expect.element(taken).not.toBeInTheDocument();
  state.status = refusedBy("newer-data");
  await later(6);
  const newer = page.getByText("A newer version of Agentville wrote this data.");
  await expect.element(newer).toBeVisible();
  const seen = new Set<string>();
  const watch = new MutationObserver(() => seen.add(document.body.textContent ?? ""));
  watch.observe(document.body, { childList: true, characterData: true, subtree: true });
  state.recover();
  await later(6);
  await expect.element(newer).not.toBeInTheDocument();
  watch.disconnect();
  expect([...seen].filter((text) => text.includes("Can't reach the Agentville engine"))).toEqual(
    [],
  );
});

/** What the page would take along through a reload now. */
function leave() {
  const KEY = "agentville.engine.outage";
  window.dispatchEvent(new Event("pagehide"));
  const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  sessionStorage.removeItem(KEY);
  return kept;
}

it.each(["never writes", "never ends"] as const)(
  "names a program that takes the request and %s in time, until the engine answers",
  async (down) => {
    using state = engine();
    await using _screen = await open();
    await later(3);
    state.down = down;
    state.status = {
      engine: null,
      health: "down",
      portHolder: { port: 5275, name: "python3", pid: 42 },
    };
    const reason = page.getByText("The program on port 5275 doesn't answer: python3 (process 42).");
    await later(30);
    expect(reason.elements()).toEqual([]);
    await later(15);
    await expect.element(reason).toBeVisible();
    state.recover();
    await later(10);
    await expect.element(reason).not.toBeInTheDocument();
    expect(leave()).toBeNull();
  },
);

it("shows and keeps nothing while an engine takes its time, whatever our server could learn", async () => {
  using state = engine();
  await using _screen = await open();
  await later(3);
  const quiet = () => {
    expect(document.body.textContent).not.toMatch(/engine|port 5275/i);
    expect(leave()).toBeNull();
  };
  // Healthy; then so busy that it doesn't say so, and our server knows the process by its lock.
  for (const health of ["ok", "down"]) {
    state.down = "never writes";
    state.status = { engine: null, health };
    await later(28);
    quiet();
    state.answerLate();
    await later(1);
    quiet();
  }
});

it("leaves behind what it knows of the outage when the page is reloaded, and nothing otherwise", async () => {
  using state = engine();
  await using _screen = await open();
  await later(3);
  expect(leave()).toBeNull();
  state.down = "refuses";
  await later(35);
  const kept = leave();
  expect(kept).toMatchObject({ answered: true, leftAt: vi.getMockedSystemTime()!.valueOf() });
  expect(kept.failed).toBeGreaterThanOrEqual(4);
  expect(kept.leftAt - kept.since).toBeGreaterThanOrEqual(30_000);
  state.recover();
  await later(6);
  expect(leave()).toBeNull();
});

it("[parity:F16] the account notice is told once on another page and leads to the accounts", async () => {
  using state = engine();
  const message = "Unused free limit reset. Work: ends Dec 23, 1:05 PM";
  state.snapshot = { accountNotice: { title: "Ending soon", message, at: START, count: 1 } };
  await using screen = await open();
  await expect.element(page.getByText(message)).toBeVisible();
  await screen.go("/village");
  await later(5);
  expect(page.getByText(message).elements()).toHaveLength(1);
});

it("[parity:B18] agents paused before a restart are offered on another page until they go on", async () => {
  using state = engine();
  const pending = { kind: "reboot", at: START - 1, ids: ["a", "b"], rebootDetected: true };
  state.snapshot = { fleet: { mode: "send", blocked: "", last: null, pending, restore: null } };
  await using _screen = await open();
  await expect.element(page.getByText("Agents paused (2)")).toBeVisible();
  state.snapshot = {
    fleet: { mode: "send", blocked: "", last: null, pending: null, restore: null },
  };
  await later(3);
  await expect.element(page.getByText("Agents paused (2)")).not.toBeInTheDocument();
});

it("[parity:G8] handoffs that wait for an answer are told once for each time a provider runs out", async () => {
  using state = engine();
  const ask = (count: number, episode: string) => {
    const [agent] = replaySnapshot().agents;
    const ids = Array.from({ length: count }, (_, index) => String(index).padStart(16, "0"));
    const handoff = { state: "planned", toProvider: "gemini", toAgentId: null, at: START };
    state.snapshot = {
      agents: ids.map((id) => ({ ...agent, id, handoff: { ...handoff, id: episode + id } })),
    };
    state.handoffs = ids.map((id) => ({
      id,
      episode,
      state: "planned",
      awaiting: "approval",
      from: { provider: "claude" },
      to: { provider: "gemini" },
    }));
  };
  await using screen = await open();
  ask(1, "claude-1");
  await later(3);
  await expect.element(page.getByText("1 handoff waits for your answer")).toBeVisible();
  ask(17, "claude-1");
  await later(3);
  const notice = page.getByText("17 handoffs wait for your answer");
  await expect.element(notice).toBeVisible();
  expect(page.getByText(/your answer/).elements()).toHaveLength(1);

  await page.getByRole("button", { name: /close|dismiss/i }).click();
  await expect.element(notice).not.toBeInTheDocument();
  ask(18, "claude-1");
  await later(3);
  await screen.go("/village");
  await later(3);
  await expect.element(page.getByText(/your answer/)).not.toBeInTheDocument();

  ask(2, "claude-2");
  await later(3);
  await expect.element(page.getByText("2 handoffs wait for your answer")).toBeVisible();
  ask(0, "claude-2");
  await later(3);
  await expect.element(page.getByText(/your answer/)).not.toBeInTheDocument();
});
