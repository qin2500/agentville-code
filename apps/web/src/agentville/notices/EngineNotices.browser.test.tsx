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
  const state = {
    down: false,
    /** What our server says while the engine is `down`. */
    status: { engine: null, health: "down" } as object,
    pause: { enabled: true, state: "idle", until: null as number | null, agents: [] as object[] },
    autoSwitch: { enabled: true, last: null as object | null, blocked: null as object | null },
    snapshot: {} as object,
  };
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === "_status") return Response.json(state.status);
    if (state.down) return Response.json({ error: "Not running" }, { status: 503 });
    if (path === "agents") return Response.json({ ...replaySnapshot(), ...state.snapshot });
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
/** Second by second, because the answers come in real time. */
const later = (seconds: number) =>
  act(async () => {
    for (let second = 0; second < seconds; second++) await vi.advanceTimersByTimeAsync(1000);
  });

const refusedBy = (code: string, holder?: object) => ({
  health: "refused",
  engine: {
    engine: "agentville",
    state: "refused",
    version: "1.0.0",
    apiVersion: 1,
    owner: "agentville",
    pid: 7,
    port: 5275,
    startedAt: START,
    features: [],
    refusal: { code, message: "The engine's own words", ...(holder && { holder }) },
  },
});

// First, because the store keeps the last answer: no engine has answered yet.
it("an engine that waits says so before its first answer, another program on its port doesn't", async () => {
  using state = engine();
  state.down = true;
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
  state.down = true;
  await later(7);
  await expect.element(warning).not.toBeInTheDocument();
  await later(30);
  await expect.element(warning).toBeVisible();
  state.down = false;
  await later(60);
  await expect.element(warning).not.toBeInTheDocument();
});

it("says why the engine doesn't run, comes back for another reason and goes when it answers", async () => {
  using state = engine();
  await using _screen = await open();
  await later(3);
  state.down = true;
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
  state.down = false;
  state.status = { engine: null, health: "ok" };
  // Far less than the minute that the list would wait after so many failures.
  await later(6);
  await expect.element(newer).not.toBeInTheDocument();
  watch.disconnect();
  expect([...seen].filter((text) => text.includes("Can't reach the Agentville engine"))).toEqual(
    [],
  );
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
