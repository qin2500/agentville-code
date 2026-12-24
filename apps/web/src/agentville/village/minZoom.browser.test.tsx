import { expect, it, vi } from "vite-plus/test";
import { replaySnapshot } from "./replay.fixture";
import { button, mount, settled, setup, slow } from "./testing/mountVillage";

/** Share of the canvas's width and height covered by anything that is not open sea. */
function islandExtent(canvas: HTMLCanvasElement) {
  const { data, width, height } = canvas
    .getContext("2d")!
    .getImageData(0, 0, canvas.width, canvas.height);
  let left = width;
  let right = 0;
  let top = height;
  let bottom = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ([0, 1, 2].every((c) => Math.abs(data[i + c]! - data[c]!) < 16)) continue;
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { width: (right - left) / width, height: (bottom - top) / height };
}

it("[parity:C14] keeps legacy's minimum zoom, where the island stays visible", async () => {
  setup();
  const payload = replaySnapshot();
  const agents = Array.from({ length: 48 }, (_, i) => ({
    ...payload.agents[0]!,
    id: "t3:local:replay-" + i,
    project: "Workshop " + (i % 6),
  }));
  await using view = await mount({ snapshot: () => ({ ...payload, agents }) });
  const canvas = await view.canvas();
  const zoomOut = button(canvas, "Zoom out");
  for (let i = 0; i < 12; i++) zoomOut.click();
  // Legacy stops at its Map level, the largest of 1/2, 1/4 and 1/8 that shows the whole town.
  await vi.waitFor(() => expect(canvas.describe().camera.z).toBe(0.5), slow);
  zoomOut.click();
  expect(canvas.describe().camera.z).toBe(0.5);
  await settled(canvas);
  const island = islandExtent(canvas);
  expect(island.width).toBeGreaterThan(0.25);
  expect(island.height).toBeGreaterThan(0.25);
});
