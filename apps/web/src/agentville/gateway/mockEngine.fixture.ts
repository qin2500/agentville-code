import { vi } from "vite-plus/test";
import { fakeTimers } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";

export const START = Date.UTC(2030, 0, 1);

// The engine here is a mocked fetch, so these prove the page's half of the pause; the e2e suite
// (test/agentville/e2e/gateway.e2e.ts) proves the rest.
export function mockEngine(mail: { outbox?: object[]; awaiting?: object[] }, pauseStatus = 200) {
  const timers = fakeTimers({ now: START });
  const pauses: { ids: string[]; paused: boolean }[] = [];
  const state: Required<typeof mail> = { outbox: [], awaiting: [], ...mail };
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === "agents") {
      const gateway = {
        configured: true,
        name: "Example gateway",
        unread: 0,
        pending: 0,
        recent: [],
        agents: [],
        ...state,
      };
      return Response.json({ ...replaySnapshot(), gateway });
    }
    if (path === "gateway/outbox/pause") {
      pauses.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: pauseStatus === 200 }, { status: pauseStatus });
    }
    throw new Error("Unexpected request " + path);
  });
  return {
    pauses,
    state,
    [Symbol.dispose]() {
      request.mockRestore();
      timers[Symbol.dispose]();
    },
  };
}

export function outgoing(id: string, seconds: number) {
  return {
    id,
    agentName: "Example",
    kind: "ask",
    to: "robin",
    subject: id,
    body: `Body of ${id}`,
    held: false,
    autoAt: START + seconds * 1000,
  };
}
