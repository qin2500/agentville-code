import { expect, it, vi } from "vite-plus/test";
import { watchVisibility } from "./visibility";

/** Resolves when the browser has told every observer made before this one what it first saw. */
const firstReport = (node: Element) =>
  new Promise<void>((resolve) => {
    const observer = new IntersectionObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(node);
  });

it.each([
  { place: "with no room around it yet", before: "left:0;width:0", after: "left:0;width:600px" },
  { place: "at the window's edge", before: "left:100vw;width:600px", after: "left:0;width:600px" },
])("draws a village that was laid out $place and then comes into view", async (at) => {
  const room = document.createElement("div");
  const look = "position:fixed;top:0;height:400px;overflow:hidden;";
  room.style.cssText = look + at.before;
  const root = document.createElement("div");
  root.style.cssText = "width:400px;height:300px";
  room.append(root);
  document.body.append(room);
  const village = { setActive: vi.fn(), release: vi.fn() };
  const stop = watchVisibility(root, () => true, village);
  try {
    await firstReport(root);
    expect(village.setActive).toHaveBeenLastCalledWith(false);
    room.style.cssText = look + at.after;
    await vi.waitFor(() => expect(village.setActive).toHaveBeenLastCalledWith(true));
    room.style.cssText = look + "left:0;width:0";
    await vi.waitFor(() => expect(village.setActive).toHaveBeenLastCalledWith(false));
  } finally {
    stop();
    room.remove();
  }
});
