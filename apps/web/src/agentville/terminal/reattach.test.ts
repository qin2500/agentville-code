// A port of Agentville's test/term-reattach.test.mjs.
import { describe, expect, it } from "vite-plus/test";

import {
  GIVE_UP_MS,
  MAX_RESTARTS,
  nextReattachStep,
  RESTART_WINDOW_MS,
  shouldAutoReattach,
} from "./reattach";

const now = 1_000_000_000;
const ok = { kind: "attach", code: 0, signal: null, why: null, restarts: [], now };

describe("shouldAutoReattach", () => {
  it("re-attaches after a clean exit of an attach pane", () => {
    expect(shouldAutoReattach(ok)).toBe(true);
  });

  it("never after a signal, a non-zero code, a pop-out, idle, shutdown or stop", () => {
    expect(shouldAutoReattach({ ...ok, signal: "SIGHUP", code: null })).toBe(false);
    expect(shouldAutoReattach({ ...ok, code: 1 })).toBe(false);
    for (const why of ["popout", "idle", "shutdown", "stop"]) {
      expect(shouldAutoReattach({ ...ok, why }), why).toBe(false);
    }
  });

  it("never for shell or resume panes", () => {
    expect(shouldAutoReattach({ ...ok, kind: "shell" })).toBe(false);
    expect(shouldAutoReattach({ ...ok, kind: "resume" })).toBe(false);
    expect(shouldAutoReattach({ ...ok, kind: null })).toBe(false);
  });

  it("caps the loop: 5 restarts in 10 minutes, older ones forgotten", () => {
    const recent = Array.from({ length: MAX_RESTARTS }, (_, i) => now - 1000 * i);
    expect(shouldAutoReattach({ ...ok, restarts: recent })).toBe(false);
    expect(shouldAutoReattach({ ...ok, restarts: recent.slice(1) })).toBe(true);
    expect(
      shouldAutoReattach({ ...ok, restarts: recent.map(() => now - RESTART_WINDOW_MS - 1) }),
    ).toBe(true);
  });
});

describe("nextReattachStep", () => {
  it("starts when live, gives up when stopped or gone, waits until the deadline", () => {
    expect(nextReattachStep({ state: "live", startedAt: now, now })).toBe("start");
    expect(nextReattachStep({ state: "stopped", startedAt: now, now })).toBe("giveup");
    expect(nextReattachStep({ state: "gone", startedAt: now, now })).toBe("giveup");
    expect(nextReattachStep({ state: "pending", startedAt: now, now: now + 1000 })).toBe("wait");
    expect(nextReattachStep({ state: "pending", startedAt: now, now: now + GIVE_UP_MS })).toBe(
      "giveup",
    );
    expect(nextReattachStep({ state: "live", startedAt: now, now: now + GIVE_UP_MS * 2 })).toBe(
      "start",
    );
  });
});
