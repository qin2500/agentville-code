import { vi } from "vite-plus/test";
import { fakeTimers } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";

export const START = Date.UTC(2030, 0, 1);

// The engine here is a mocked fetch, so these prove the page's half of the pause; the e2e suite
// (test/agentville/e2e/gateway.e2e.ts) proves the rest.
export function mockEngine(
  mail: { outbox?: object[]; awaiting?: object[]; recent?: object[] },
  pauseStatus = 200,
  /** What other routes answer, and what else `agents` does. */
  others: Readonly<Record<string, object>> = {},
) {
  const timers = fakeTimers({ now: START });
  const pauses: { ids: string[]; paused: boolean }[] = [];
  /** What was decided, as "approve first". */
  const decisions: string[] = [];
  const state: Required<typeof mail> = { outbox: [], awaiting: [], recent: [], ...mail };
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === "agents") {
      const gateway = {
        configured: true,
        name: "Example gateway",
        unread: 0,
        pending: 0,
        agents: [
          { id: "lead", name: "Lead", project: "docs", live: true, important: false, talk: 1 },
        ],
        ...state,
      };
      return Response.json({ ...replaySnapshot(), ...others.agents, gateway });
    }
    if (path === "gateway/outbox/pause") {
      pauses.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: pauseStatus === 200 }, { status: pauseStatus });
    }
    const other = others[path];
    if (other) return Response.json(other);
    const { id, key, decision } = JSON.parse(String(init?.body ?? "{}"));
    if (path === "gateway/outbox/hold") {
      decisions.push("hold " + id);
      state.outbox = state.outbox.map((item) =>
        "id" in item && item.id === id ? { ...item, held: true, autoAt: null } : item,
      );
      return Response.json({ held: true });
    }
    if (path === "gateway/outbox/decide" || path === "gateway/route/decide") {
      decisions.push(`${decision} ${id ?? key}`);
      state.outbox = state.outbox.filter((item) => !("id" in item && item.id === id));
      state.awaiting = state.awaiting.filter((item) => !("key" in item && item.key === key));
      return Response.json({ status: decision === "reject" ? "rejected" : "sent" });
    }
    throw new Error("Unexpected request " + path);
  });
  return {
    pauses,
    decisions,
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

export function incoming(key: string) {
  return {
    key,
    from: "robin",
    agentId: "lead",
    decision: "send",
    subject: key,
    body: `Body of ${key}`,
    agentName: "Lead",
  };
}
