/** An engine that can be stopped, and the notices of a page that asks it. */
import { vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../render";
import { ToastProvider } from "../../src/components/ui/toast";
import { replaySnapshot } from "../../src/agentville/village/replay.fixture";
import { EngineNotices } from "../../src/agentville/notices/EngineNotices";

export const START = Date.UTC(2030, 0, 1);

/** Another program on the engine's port: it answers with an error, never, or never to the end. */
export type Down = "refuses" | "never writes" | "never ends";

/** After this long our server knows who has the port, and gives up what another program holds. */
const GIVEN_UP_MS = 9_000;

/**
 * Requests that hang until our server gives them up because `isTaken`, the program behind them
 * quits, or an answer comes.
 */
function holdRequests(isTaken: () => boolean) {
  const held = new Set<{
    readonly fail: (reason: unknown) => void;
    readonly answer?: () => void;
  }>();
  return {
    hold(
      down: Down,
      signal: AbortSignal | null | undefined,
      respond: () => Response,
    ): Response | Promise<Response> {
      if (down === "refuses") return Response.json({ error: "Not running" }, { status: 503 });
      if (down === "never writes")
        return new Promise((resolve, reject) => {
          held.add({ fail: reject, answer: () => resolve(respond()) });
          signal?.addEventListener("abort", () => reject(signal.reason));
          setTimeout(() => {
            if (isTaken()) resolve(Response.json({ error: "Not running" }, { status: 503 }));
          }, GIVEN_UP_MS);
        });
      const body = new ReadableStream({
        start(stream) {
          const fail = (reason: unknown) => stream.error(reason);
          held.add({ fail });
          signal?.addEventListener("abort", () => fail(signal.reason));
          setTimeout(() => {
            if (isTaken()) fail(new TypeError("network error"));
          }, GIVEN_UP_MS);
        },
      });
      return new Response(body, { headers: { "content-type": "application/json" } });
    },
    end(how: "answer" | "fail") {
      for (const { answer, fail } of held)
        if (how === "answer" && answer) answer();
        else fail(new TypeError("Failed to fetch"));
      held.clear();
    },
  };
}

/** An engine that answers with `state`, or as `state.down` says. */
export function engine() {
  const timers = fakeTimers({ now: START });
  localStorage.removeItem("va.autoswitch.seen");
  localStorage.removeItem("agentville.fleet.nudge");
  localStorage.removeItem("agentville.handoffs.told");
  const state = {
    down: null as Down | null,
    /** What our server says while the engine is `down`. */
    status: { engine: null, health: "down" } as object,
    pause: { enabled: true, state: "idle", until: null as number | null, agents: [] as object[] },
    autoSwitch: { enabled: true, last: null as object | null, blocked: null as object | null },
    snapshot: {} as object,
    handoffs: [] as object[],
  };
  const requests = holdRequests(() => "portHolder" in state.status);
  const respond = (path: string) => {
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
  };
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === "_status") return Response.json(state.status);
    if (state.down) return requests.hold(state.down, init?.signal, () => respond(path));
    return respond(path);
  });
  return Object.assign(state, {
    /** The program goes, and an engine answers from now on. */
    recover() {
      state.down = null;
      state.status = { engine: null, health: "ok" };
      requests.end("fail");
    },
    /** It was the engine all along: what still waits gets its answer now. */
    answerLate() {
      state.down = null;
      requests.end("answer");
    },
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
