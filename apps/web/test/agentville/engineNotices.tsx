/** An engine that can be stopped, and the notices of a page that asks it. */
import { vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../render";
import { ToastProvider } from "../../src/components/ui/toast";
import { replaySnapshot } from "../../src/agentville/village/replay.fixture";
import { EngineNotices } from "../../src/agentville/notices/EngineNotices";

export const START = Date.UTC(2030, 0, 1);

/** An engine that answers with `state`, or not at all while `state.down`. */
export function engine() {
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
export async function open() {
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
export const later = (seconds: number) =>
  act(async () => {
    for (let second = 0; second < seconds; second++) await vi.advanceTimersByTimeAsync(1000);
  });

export const refusedBy = (code: string, holder?: object) => ({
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
