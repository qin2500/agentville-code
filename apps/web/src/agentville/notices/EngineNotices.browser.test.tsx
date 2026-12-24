/** The village's warnings and announcements, for someone on another page. */
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { replaySnapshot } from "../village/replay.fixture";
import { EngineNotices } from "./EngineNotices";

const START = Date.UTC(2030, 0, 1);

/** An engine that answers with `state`, or not at all while `state.down`. */
function engine() {
  const timers = fakeTimers({ now: START });
  localStorage.removeItem("va.autoswitch.seen");
  localStorage.removeItem("agentville.fleet.nudge");
  localStorage.removeItem("agentville.handoffs.told");
  const state = {
    down: false,
    pause: { enabled: true, state: "idle", until: null as number | null, agents: [] as object[] },
    autoSwitch: { enabled: true, last: null as object | null, blocked: null as object | null },
    snapshot: {} as object,
    handoffs: [] as object[],
  };
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    if (state.down) return Response.json({ error: "Not running" }, { status: 503 });
    const path = String(url).replace("/api/agentville/", "");
    if (path === "agents") return Response.json({ ...replaySnapshot(), ...state.snapshot });
    if (path === "handoffs") return Response.json({ handoffs: state.handoffs });
    if (path === "usage-pause") return Response.json(state.pause);
    if (path === "spend?minutes=60") {
      const none = { input: 0, output: 0, cacheRead: 0, tokens: 0 };
      const spend = {
        minutes: 60,
        step: 1,
        catchingUp: false,
        recent: [],
        series: [],
        last60: none,
        day: none,
        week: none,
        codex: none,
        dayCodex: none,
        weekCodex: none,
      };
      return Response.json({ spend, projection: null, autoSwitch: state.autoSwitch });
    }
    throw new Error("Unexpected request " + path);
  });
  return Object.assign(state, {
    [Symbol.dispose]() {
      request.mockRestore();
      timers[Symbol.dispose]();
    },
  });
}

/** The notices on a page other than the village, and a way to another one. */
async function open() {
  const screen = await render(
    <ToastProvider>
      <EngineNotices />
    </ToastProvider>,
  );
  const go = (to: string) => act(() => screen.router!.navigate({ to }));
  await go("/settings/general");
  return { go, [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose]() };
}
const later = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));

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
  state.down = true;
  await later(7);
  await expect.element(warning).not.toBeInTheDocument();
  await later(30);
  await expect.element(warning).toBeVisible();
  state.down = false;
  await later(60);
  await expect.element(warning).not.toBeInTheDocument();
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
