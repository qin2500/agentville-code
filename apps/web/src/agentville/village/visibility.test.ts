import { expect, it, vi } from "vite-plus/test";
import { villageFps, watchVisibility } from "./visibility";

it("caps the village at eight fps and disables ambient motion for still views", () => {
  expect(villageFps(false, false)).toBe(8);
  expect(villageFps(true, false)).toBe(0);
  expect(villageFps(false, true)).toBe(0);
  expect(villageFps(false, false, true)).toBe(0);
});

it("stops offscreen, covered and hidden villages and releases after one hidden minute", () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  let intersect!: (entries: { intersectionRatio: number }[]) => void;
  const disconnect = vi.fn();
  let coverChanged!: () => void;
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(callback: () => void) {
        coverChanged = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const village = { setActive: vi.fn(), release: vi.fn() };
  let uncovered = true;
  try {
    const stop = watchVisibility({} as HTMLElement, () => uncovered, village);
    expect(village.setActive).toHaveBeenLastCalledWith(false);
    intersect([{ intersectionRatio: 1 }]);
    expect(village.setActive).toHaveBeenLastCalledWith(true);
    uncovered = false;
    coverChanged();
    expect(village.setActive).toHaveBeenLastCalledWith(false);
    uncovered = true;
    coverChanged();
    expect(village.setActive).toHaveBeenLastCalledWith(true);
    intersect([{ intersectionRatio: 0 }]);
    expect(village.setActive).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(59_999);
    uncovered = false;
    intersect([{ intersectionRatio: 1 }]);
    expect(village.setActive).toHaveBeenLastCalledWith(false);
    uncovered = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(1);
    expect(village.release).not.toHaveBeenCalled();
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(village.setActive).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(60_000);
    expect(village.release).toHaveBeenCalledOnce();
    stop();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
