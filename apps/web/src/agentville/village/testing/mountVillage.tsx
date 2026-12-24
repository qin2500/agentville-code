/** The village page over a fleet, as the browser tests drive it. */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { createVillage } from "@matthxie/switchboard-city";
import { expect, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../../test/render";
import { GatewayHost } from "../../gateway/GatewayHost";
import { usePanelStore } from "../../panel/panelStore";
import { VillagePage } from "../../shell/VillagePage";
import { paritySnapshot } from "../parity.fixture";
import { usePeekStore } from "../peekStore";
import "../../../index.css";

export type Canvas = HTMLCanvasElement &
  Pick<ReturnType<typeof createVillage>, "describe"> & {
    // Layout facts: each city's growth tier and what was placed on its lots.
    debug(): {
      villages: { name: string; tier: number }[];
      items: {
        id: string;
        kind: string;
        building: boolean;
        // The building's art, such as "windmill".
        look: string;
        village: string | null;
        agentId: string | null;
        // Tiles.
        x: number;
        y: number;
        w: number;
        h: number;
      }[];
      // Sprites the renderer still has to build.
      sprites: { pending: number; groundPending: number } | null;
      // Animals and other strollers, in world pixels.
      walkers: { id: string; x: number; y: number }[];
    };
  };
export const slow = { timeout: 8000 };
const NOON = new Date(2026, 0, 15, 12).getTime();
export const NIGHT = new Date(2026, 0, 15, 23).getTime();
// Set VILLAGE_SHOTS to a folder to keep screenshots for review.
const shots = import.meta.env.VITE_VILLAGE_SHOTS as string | undefined;
export const shot = async (name: string) => {
  if (shots) await page.screenshot({ path: shots + "/" + name + ".png" });
};

type Mount = {
  panel?: "docked" | "collapsed" | "full";
  now?: number;
  width?: number;
  height?: number;
  // Room the app's own sidebar takes from the window.
  left?: number;
  // A message held for the user, which opens the gateway pop-up.
  mail?: boolean;
  // What the engine answers with on each poll.
  snapshot?: () => object;
  // Answers the town layout route, for a window that syncs its town.
  plan?: (init?: RequestInit) => Response;
  // Everything comes from the vendored engine on its fixture homes, on the real clock.
  engine?: boolean;
};
const heldMail = {
  configured: true,
  name: "Messages",
  unread: 0,
  pending: 1,
  awaiting: [],
  outbox: [{ id: "out-1", agentName: "lead", body: "Hello", kind: "ask", to: "Test", held: true }],
  recent: [],
  agents: [],
};

export async function mount(options: Mount = {}) {
  await page.viewport(options.width ?? 1440, options.height ?? 900);
  if (!options.engine) vi.setSystemTime(options.now ?? NOON);
  usePanelStore.getState().setPanelMode(options.panel ?? "collapsed");
  const first = { ...paritySnapshot(), ...(options.mail ? { gateway: heldMail } : {}) };
  const payload = options.snapshot ?? (() => first);
  const original = window.fetch.bind(window);
  const request = vi.spyOn(window, "fetch").mockImplementation((url, init) => {
    if (options.engine && String(url).startsWith("/api/agentville/"))
      return original(String(url).replace("/api/agentville/", "/__test-engine/api/"), init);
    if (String(url) === "/api/agentville/world-plan")
      return Promise.resolve(
        options.plan?.(init) ??
          Response.json({ v: 1, keys: { "va.engine2.seed": { rev: 1, value: 1234567 } } }),
      );
    if (String(url) === "/api/agentville/agents") return Promise.resolve(Response.json(payload()));
    if (String(url).startsWith("/api/agentville/"))
      return Promise.resolve(Response.json({ ok: true }));
    return original(url, init);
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
  const screen = await render(
    <div className="fixed inset-0 flex" style={{ left: options.left ?? 0 }}>
      <RouterProvider router={router} />
      {/* The app draws it beside its pages. */}
      <GatewayHost />
    </div>,
    { router: false },
  );
  const canvasNow = () => screen.container.querySelector("canvas") as Canvas | null;
  const canvas = async () =>
    vi.waitFor(() => {
      const element = canvasNow();
      if (!element?.describe?.().agents.length) throw new Error("Waiting for the town");
      return element;
    }, slow);
  return {
    screen,
    canvas,
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      request.mockRestore();
      vi.useRealTimers();
    },
  };
}

const complete = (canvas: Canvas) => {
  expect(canvas.describe().loop.art).toBe("ready");
  expect(canvas.debug().sprites).toMatchObject({ pending: 0, groundPending: 0 });
};
/** A still town has every sprite in and has stopped drawing: no zoom or late frame is under way. */
export async function atRest(canvas: Canvas) {
  let last = -1;
  await vi.waitFor(() => {
    complete(canvas);
    const { frames } = canvas.describe().loop;
    expect(frames).toBeGreaterThan(0);
    const before = last;
    last = frames;
    expect(frames).toBe(before);
  }, slow);
}
/** The town is drawn, every sprite is in, and a moving town has painted again since. */
export async function settled(canvas: Canvas) {
  await vi.waitFor(() => expect(canvas.describe().loop.art).toBe("ready"), slow);
  const { fps, frames } = canvas.describe().loop;
  if (fps === 0) return atRest(canvas);
  await vi.waitFor(() => {
    complete(canvas);
    expect(canvas.describe().loop.frames).toBeGreaterThan(frames + 2);
  }, slow);
}

export const pointer = (canvas: Canvas, type: string, x: number, y: number) => {
  const bounds = canvas.getBoundingClientRect();
  canvas.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      pointerId: 1,
      pointerType: "mouse",
      clientX: bounds.left + x,
      clientY: bounds.top + y,
    }),
  );
};
export const centre = (canvas: Canvas, id: string) => {
  const rect = canvas.describe().agents.find((a) => a.id === id)!.rect!;
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
};
// The town opens at Map zoom; badges and name tags are drawn from 1x.
export async function zoomIn(canvas: Canvas) {
  button(canvas, "Zoom in").click();
  await vi.waitFor(() => expect(canvas.describe().camera.z).toBeGreaterThanOrEqual(1), slow);
  await settled(canvas);
}
export const labels = (canvas: Canvas) =>
  [...canvas.parentElement!.querySelectorAll("[data-village-labels] > div")].map(
    (node) => node as HTMLElement,
  );
export const button = (canvas: Canvas, name: string) =>
  canvas.parentElement!.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;

// Every test starts from a browser that has never opened the village.
export function setup() {
  usePeekStore.getState().setOpen(false);
  localStorage.clear();
  history.replaceState(history.state, "", location.pathname + location.search);
}

// Pixels of the important star's gold on and just above a villager.
export function gold(canvas: Canvas, id: string) {
  const rect = canvas.describe().agents.find((a) => a.id === id)?.rect;
  if (!rect) return 0;
  const k = canvas.width / canvas.getBoundingClientRect().width;
  const { data } = canvas
    .getContext("2d")!
    .getImageData((rect.x - 20) * k, (rect.y - 20) * k, (rect.w + 40) * k, (rect.h + 30) * k);
  let count = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i] === 0xff && data[i + 1] === 0xd2 && data[i + 2] === 0x3f) count++;
  return count;
}

export async function brightness(canvas: HTMLCanvasElement) {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) total += data[i]! + data[i + 1]! + data[i + 2]!;
  return total / (data.length / 4) / 3;
}

type Item = ReturnType<Canvas["debug"]>["items"][number];
/** Where a tile corner of a project's town is drawn, in canvas CSS pixels, and back. */
export function tiles(canvas: Canvas, project: string) {
  const town = canvas.describe().projects.find((p) => p.name === project)!;
  const { x: x0, y: y0, w, h } = town.tiles;
  const k = town.rect.w / (w + h);
  return {
    // CSS pixels per world pixel (a tile is 32 by 16).
    scale: k / 16,
    at: (x: number, y: number) => ({
      x: town.rect.x + (x - y - (x0 - y0 - h)) * k,
      y: town.rect.y + ((x + y - x0 - y0) * k) / 2,
    }),
    from(x: number, y: number) {
      const across = (x - town.rect.x) / k + (x0 - y0 - h);
      const down = ((y - town.rect.y) * 2) / k + x0 + y0;
      return { x: (down + across) / 2, y: (down - across) / 2 };
    },
  };
}
/** Canvas pixels of a building: its footprint and what stands `tall` world pixels above it. */
export function pixelsOf(canvas: Canvas, item: Item, tall: number) {
  const { at, scale } = tiles(canvas, item.village!);
  const left = at(item.x, item.y + item.h).x;
  const right = at(item.x + item.w, item.y).x;
  const top = at(item.x, item.y).y - tall * scale;
  const bottom = at(item.x + item.w, item.y + item.h).y;
  const k = canvas.width / canvas.getBoundingClientRect().width;
  return canvas
    .getContext("2d")!
    .getImageData(left * k, top * k, (right - left) * k, (bottom - top) * k);
}
