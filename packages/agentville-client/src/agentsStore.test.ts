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

  describe("a request without an answer", () => {
    function hanging() {
      const get = vi.fn<(...args: Array<any>) => Promise<any>>(
        (_path, _schema, { signal }) =>
          new Promise((_resolve, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason)),
          ),
      );
      const takenByAnother = vi.fn<(signal: AbortSignal) => Promise<boolean>>(async () => false);
      const store = createAgentsStore({
        client: { get } as unknown as EngineClient,
        visibility: { isVisible: () => true, subscribe: () => () => {} },
        takenByAnother,
      });
      const listener = vi.fn();
      store.subscribe(listener);
      return { store, get, takenByAnother, listener };
    }

    it("is given up once another program is known to have taken it", async () => {
      const { store, get, takenByAnother } = hanging();
      takenByAnother.mockResolvedValue(true);
      await advance(4_999);
      expect(takenByAnother).not.toHaveBeenCalled();
      await advance(1);
      expect(store.getState().error).toBeInstanceOf(Error);
      expect(takenByAnother).toHaveBeenCalledOnce();
      await expectNextPollAfter(get, 4_000);
    });

    it("keeps its full time with a slow engine, and shows nothing until then", async () => {
      const { takenByAnother, listener, store } = hanging();
      takenByAnother.mockRejectedValueOnce(new Error("our server is busy too"));
      await advance(29_999);
      expect(takenByAnother.mock.calls.length).toBeGreaterThan(3);
      expect(listener).not.toHaveBeenCalled();
      await advance(1);
      expect(store.getState().error).toBeInstanceOf(Error);
    });

    it("counts when it comes while the other question is still open", async () => {
      const { store, get, takenByAnother } = hanging();
      let answer: (value: unknown) => void = () => {};
      get.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      let taken: (value: boolean) => void = () => {};
      takenByAnother.mockImplementation(() => new Promise((resolve) => (taken = resolve)));
      // The first request hangs in the old way until its timeout.
      await advance(30_000 + 4_000 + 5_000);
      answer(snapshot);
      await advance(0);
      const asked = takenByAnother.mock.calls.length;
      taken(false);
      // The next poll starts after 2 s and is slow after 5 more.
      await advance(6_999);
      expect(store.getState()).toMatchObject({ snapshot, error: null });
      expect(takenByAnother).toHaveBeenCalledTimes(asked);
    });
  });
});
