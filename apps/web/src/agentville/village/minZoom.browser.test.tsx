import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { createVillage } from "@matthxie/switchboard-city";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { usePanelStore } from "../panel/panelStore";
import { VillagePage } from "../shell/VillagePage";
import { replaySnapshot } from "./replay.fixture";
import "../../index.css";

// The first frame and the screenshot take longer than the default wait on a loaded machine.
const slow = { timeout: 5000 };

type Canvas = HTMLCanvasElement & Pick<ReturnType<typeof createVillage>, "describe">;

// Share of the screenshot's width and height covered by anything that is not open sea.
async function islandExtent(canvas: HTMLCanvasElement) {
  const image = new Image();
  const png = await page.screenshot({ element: canvas, base64: true, save: false });
  image.src = "data:image/png;base64," + png;
  await image.decode();
  const copy = document.createElement("canvas");
  copy.width = image.width;
  copy.height = image.height;
  const context = copy.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, copy.width, copy.height);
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
  await page.viewport(1440, 900);
  // The Team panel opens full, as in legacy; collapse it so the village has the whole page.
  usePanelStore.getState().setPanelMode("collapsed");
  const payload = replaySnapshot();
  const agents = Array.from({ length: 48 }, (_, i) => ({
    ...payload.agents[0]!,
    id: "t3:local:replay-" + i,
    project: "Workshop " + (i % 6),
  }));
  const original = window.fetch.bind(window);
  using _request = vi.spyOn(window, "fetch").mockImplementation((url, options) => {
    if (String(url) === "/api/agentville/world-plan")
      return Promise.resolve(Response.json({ v: 1, keys: {} }));
    if (String(url) === "/api/agentville/agents")
      return Promise.resolve(Response.json({ ...payload, agents }));
    return original(url, options);
  });
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/village",
    component: VillagePage,
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/village"] }),
  });
  await router.load();
  await using screen = await render(
    <div className="fixed inset-0 flex">
      <RouterProvider router={router} />
    </div>,
    { router: false },
  );
  const canvas = await vi.waitFor(() => {
    const element = screen.container.querySelector("canvas") as Canvas | null;
    if (!element?.describe?.().projects.length) throw new Error("Waiting for the town");
    return element;
  }, slow);
  const zoomOut =
    canvas.parentElement!.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!;
  for (let i = 0; i < 12; i++) zoomOut.click();
  // Legacy stops at its Map level, the largest of 1/2, 1/4 and 1/8 that shows the whole town.
  await vi.waitFor(() => expect(canvas.describe().camera.z).toBe(0.5), slow);
  zoomOut.click();
  expect(canvas.describe().camera.z).toBe(0.5);
  // Only the drawn town counts: labels and controls sit over the canvas.
  for (const overlay of canvas.parentElement!.children)
    if (overlay !== canvas) (overlay as HTMLElement).style.visibility = "hidden";
  await vi.waitFor(async () => {
    const island = await islandExtent(canvas);
    console.log("island", JSON.stringify(island));
    expect(island.width).toBeGreaterThan(0.25);
    expect(island.height).toBeGreaterThan(0.25);
  }, slow);
});
