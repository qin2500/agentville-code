import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createAgentsStore, type PollVisibility } from "./agentsStore.ts";
import { createEngineClient, type EngineClient } from "./client.ts";

const snapshot = { serverTime: 1 };

function setup({ visible = true } = {}) {
  let isVisible = visible;
  let onChange: (() => void) | undefined;
  const visibility: PollVisibility = {
    isVisible: () => isVisible,
    subscribe: (listener) => {
      onChange = listener;
      return () => {
        onChange = undefined;
      };
    },
  };
  const get = vi.fn<(...args: Array<any>) => Promise<any>>(async () => snapshot);
  const store = createAgentsStore({
    client: { get } as unknown as EngineClient,
    visibility,
  });
  const show = (next: boolean) => {
    isVisible = next;
    onChange?.();
  };
  return { store, get, show, watching: () => onChange !== undefined };
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** The fake clock. */
const now = () => vi.getMockedSystemTime()!.getTime();

/** Asserts the next poll happens after exactly `ms`. */
async function expectNextPollAfter(get: ReturnType<typeof setup>["get"], ms: number) {
  const calls = get.mock.calls.length;
  await advance(ms - 1);
  expect(get).toHaveBeenCalledTimes(calls);
  await advance(1);
  expect(get).toHaveBeenCalledTimes(calls + 1);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("agentsStore", () => {
  it("does nothing without subscribers", async () => {
    const { get, watching } = setup();
    await advance(60_000);
    expect(get).not.toHaveBeenCalled();
    expect(watching()).toBe(false);
  });

  it("polls at once, then every 2 s while visible", async () => {
    const { store, get } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    await advance(0);
    expect(get).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ snapshot, error: null });
    expect(listener).toHaveBeenCalledOnce();
    await expectNextPollAfter(get, 2_000);
    await expectNextPollAfter(get, 2_000);
  });

  it("polls every 15 s while hidden, and at once when shown again", async () => {
    const { store, get, show } = setup({ visible: false });
    store.subscribe(() => {});
    await advance(0);
    await expectNextPollAfter(get, 15_000);
    show(true);
    await advance(0);
    expect(get).toHaveBeenCalledTimes(3);
    await expectNextPollAfter(get, 2_000);
    show(false);
    await expectNextPollAfter(get, 15_000);
  });

  /** An engine with a gateway: one message waits from `cameAt`, but the agents have it only later. */
  function withGateway(cameAt: number, { oldAnswers = 0, refused = false } = {}) {
    const start = now();
    const came = () => now() - start >= cameAt;
    const sent = { id: "sent", status: "sent" };
    const at: { agents: number[]; outbox: number[] } = { agents: [], outbox: [] };
    let old = oldAnswers;
    const set = setup({ visible: false });
    set.get.mockImplementation(async (path) => {
      at[path === "agents" ? "agents" : "outbox"].push(now() - start);
      if (path === "agents")
        return { ...snapshot, gateway: { outbox: came() && old-- <= 0 ? [{ id: "m" }] : [] } };
      if (refused) throw new Error("refused");
      return { items: came() ? [{ id: "m", status: "pending" }, sent] : [sent] };
    });
    let shownAt: number | undefined;
    set.store.subscribe(() => {
      if (set.store.getState().snapshot?.gateway?.outbox.length) shownAt ??= now() - start;
    });
    return { ...set, at, shownAt: () => shownAt };
  }

  it.each([10, 2_990, 3_010, 8_000, 11_990, 12_010, 14_990])(
    "shows a hidden page a message in under 6 s, also after two old answers (%i ms after a poll)",
    async (cameAt) => {
      const { at, shownAt } = withGateway(cameAt, { oldAnswers: 2 });
      await advance(cameAt + 6_000);
      expect(shownAt()! - cameAt).toBeLessThan(6_000);
      // Then it is quiet again.
      const asked = at.agents.length;
      await advance(60_000);
      expect(at.agents.length - asked).toBeLessThanOrEqual(4);
      expect(at.agents.length - asked).toBeGreaterThanOrEqual(3);
    },
  );

  it("asks a hidden page's gateway every 3 s, a visible one's or none never", async () => {
    const { at, show } = withGateway(Infinity);
    await advance(30_000);
    expect(at.agents).toEqual([0, 15_000, 30_000]);
    expect(at.outbox).toEqual([3, 6, 9, 12, 15, 18, 21, 24, 27, 30].map((s) => s * 1_000));
    show(true);
    await advance(10_000);
    expect(at.outbox).toHaveLength(10);
    const none = setup({ visible: false });
    none.store.subscribe(() => {});
    await advance(60_000);
    expect(new Set(none.get.mock.calls.map(([path]) => path))).toEqual(new Set(["agents"]));
  });

  it("gives up on a message that the agents never show", async () => {
    const { at } = withGateway(0, { oldAnswers: Infinity });
    await advance(60_000);
    expect(at.agents.length).toBeLessThan(16);
  });

  it("waits for the next poll, 15 s after the last, when the outbox can't be read", async () => {
    const { at, store } = withGateway(0, { refused: true });
    await advance(35_000);
    expect(at).toEqual({ agents: [0, 15_000, 30_000], outbox: [3_000, 18_000, 33_000] });
    expect(store.getState().error).toBeNull();
  });

  it("drops a look at the outbox when the page is shown or nobody listens", async () => {
    const { store, get, show } = setup({ visible: false });
    get.mockImplementation((path) =>
      path === "agents"
        ? Promise.resolve({ ...snapshot, gateway: { outbox: [] } })
        : new Promise(() => {}),
    );
    const stop = store.subscribe(() => {});
    await advance(3_000);
    const look = get.mock.calls.at(-1)!;
    expect(look[0]).toBe("gateway/outbox");
    show(true);
    await advance(0);
    expect(get.mock.calls.at(-1)![0]).toBe("agents");
    expect(look[2].signal.aborted).toBe(true);
    await expectNextPollAfter(get, 2_000);
    show(false);
    await advance(3_000);
    const last = get.mock.calls.at(-1)!;
    expect(last[0]).toBe("gateway/outbox");
    stop();
    expect(last[2].signal.aborted).toBe(true);
  });

  it("backs off on errors, keeps the last snapshot and recovers", async () => {
    const { store, get } = setup();
    store.subscribe(() => {});
    await advance(0);
    const error = new Error("refused");
    get.mockRejectedValue(error);
    await expectNextPollAfter(get, 2_000);
    expect(store.getState()).toMatchObject({ snapshot, error });
    for (const ms of [4_000, 5_000, 5_000]) await expectNextPollAfter(get, ms);
    get.mockResolvedValue(snapshot);
    await expectNextPollAfter(get, 5_000);
    expect(store.getState().error).toBeNull();
    await expectNextPollAfter(get, 2_000);
  });

  it.each([true, false])(
    "is back at most 5 s after an engine that was away for 5 minutes (visible: %s)",
    async (visible) => {
      const { store, get } = setup({ visible });
      get.mockRejectedValue(new Error("refused"));
      store.subscribe(() => {});
      await advance(5 * 60_000);
      expect(store.getState()).toMatchObject({ snapshot: null, error: expect.any(Error) });
      get.mockResolvedValue(snapshot);
      await advance(5_000);
      expect(store.getState()).toMatchObject({ snapshot, error: null });
    },
  );

  it("reports an error, and keeps the last fleet, when no agent can be read", async () => {
    const counts = {
      building: 0,
      stalled: 0,
      waiting: 0,
      resting: 1,
      errors: 0,
      prompts: 0,
      continuable: 0,
    };
    const body = { serverTime: 1, counts, sources: {}, warnings: [] };
    let agents: unknown[] = [];
    const store = createAgentsStore({
      client: createEngineClient({
        baseUrl: "http://engine.test",
        fetch: async () => Response.json({ ...body, agents }),
      }),
    });
    using _log = vi.spyOn(console, "log").mockImplementation(() => {});
    store.subscribe(() => {});
    await vi.waitFor(() => expect(store.getState().updatedAt).not.toBeNull());
    const { snapshot: last } = store.getState();
    expect(store.getState().error).toBeNull();
    agents = [{ id: "a", from: "a newer engine" }];
    await advance(2_000);
    expect(store.getState().snapshot).toBe(last);
    expect(String(store.getState().error)).toContain("None of the engine's agents could be read");
  });

  it("asks at once when told to, but not beside a running request or without a subscriber", async () => {
    const { store, get } = setup();
    store.refresh();
    await advance(0);
    expect(get).not.toHaveBeenCalled();
    const stop = store.subscribe(() => {});
    store.refresh();
    await advance(0);
    expect(get).toHaveBeenCalledTimes(1);
    store.refresh();
    await advance(0);
    expect(get).toHaveBeenCalledTimes(2);
    await expectNextPollAfter(get, 2_000);
    stop();
  });

  it("stops when the last subscriber leaves, and starts again", async () => {
    const { store, get, watching } = setup();
    const listener = () => {};
    const first = store.subscribe(listener);
    const second = store.subscribe(listener);
    await advance(0);
    first();
    await expectNextPollAfter(get, 2_000);
    second();
    expect(watching()).toBe(false);
    await advance(60_000);
    expect(get).toHaveBeenCalledTimes(2);
    store.subscribe(listener);
    await advance(0);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("aborts a running request on unsubscribe and drops its answer", async () => {
    const { store, get } = setup();
    let answer: (value: unknown) => void = () => {};
    get.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const { signal } = get.mock.calls[0]![2] as { signal: AbortSignal };
    unsubscribe();
    expect(signal.aborted).toBe(true);
    answer(snapshot);
    await advance(60_000);
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState().snapshot).toBeNull();
    expect(get).toHaveBeenCalledOnce();
  });

  it("never overlaps requests, and gives up on a hung one", async () => {
    const { store, get, show } = setup();
    get.mockImplementation(
      (_path, _schema, { signal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
    );
    store.subscribe(() => {});
    show(false);
    show(true);
    await advance(29_999);
    expect(get).toHaveBeenCalledOnce();
    await advance(1);
    expect(store.getState().error).toBeInstanceOf(Error);
    await expectNextPollAfter(get, 4_000);
  });
});
