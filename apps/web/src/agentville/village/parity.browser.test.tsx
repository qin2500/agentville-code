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
import { paritySnapshot } from "./parity.fixture";
import { usePeekStore } from "./peekStore";
import "../../index.css";

type Canvas = HTMLCanvasElement &
  Pick<ReturnType<typeof createVillage>, "describe"> & {
    // Layout facts: each city's growth tier and what was placed on its lots.
    debug(): {
      villages: { name: string; tier: number }[];
      items: { id: string; kind: string; building: boolean }[];
    };
  };
const slow = { timeout: 8000 };
const NOON = new Date(2026, 0, 15, 12).getTime();
const NIGHT = new Date(2026, 0, 15, 23).getTime();
// Set VILLAGE_SHOTS to a folder to keep screenshots for review.
const shots = import.meta.env.VITE_VILLAGE_SHOTS as string | undefined;
const shot = async (name: string) => {
  if (shots) await page.screenshot({ path: shots + "/" + name + ".png" });
};

type Mount = {
  panel?: "docked" | "collapsed" | "full";
  now?: number;
  width?: number;
  // Room the app's own sidebar takes from the window.
  left?: number;
  // A message held for the user, which opens the gateway pop-up.
  mail?: boolean;
  // What the engine answers with on each poll.
  snapshot?: () => object;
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

async function mount(options: Mount = {}) {
  await page.viewport(options.width ?? 1440, 900);
  vi.setSystemTime(options.now ?? NOON);
  usePanelStore.getState().setPanelMode(options.panel ?? "collapsed");
  const first = { ...paritySnapshot(), ...(options.mail ? { gateway: heldMail } : {}) };
  const payload = options.snapshot ?? (() => first);
  const original = window.fetch.bind(window);
  const request = vi.spyOn(window, "fetch").mockImplementation((url, init) => {
    if (String(url) === "/api/agentville/world-plan")
      return Promise.resolve(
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

// The town is drawn, every sprite is in, and a moving town has painted again since.
async function settled(canvas: Canvas) {
  await vi.waitFor(() => expect(canvas.describe().loop.art).toBe("ready"), slow);
  const { fps, frames } = canvas.describe().loop;
  if (fps > 0)
    await vi.waitFor(() => expect(canvas.describe().loop.frames).toBeGreaterThan(frames + 2), slow);
}

const pointer = (canvas: Canvas, type: string, x: number, y: number) => {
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
const centre = (canvas: Canvas, id: string) => {
  const rect = canvas.describe().agents.find((a) => a.id === id)!.rect!;
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
};
// The town opens at Map zoom; badges and name tags are drawn from 1x.
async function zoomIn(canvas: Canvas) {
  button(canvas, "Zoom in").click();
  await vi.waitFor(() => expect(canvas.describe().camera.z).toBeGreaterThanOrEqual(1), slow);
  await settled(canvas);
}
const labels = (canvas: Canvas) =>
  [...canvas.parentElement!.querySelectorAll("[data-village-labels] > div")].map(
    (node) => node as HTMLElement,
  );
const button = (canvas: Canvas, name: string) =>
  canvas.parentElement!.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;

// Every test starts from a browser that has never opened the village.
function setup() {
  usePeekStore.getState().setOpen(false);
  localStorage.clear();
  history.replaceState(history.state, "", location.pathname + location.search);
}

it("[parity:C1] [parity:C8] draws a neighbourhood per project, its villagers and its PR history", async () => {
  setup();
  await using view = await mount();
  const canvas = await view.canvas();
  await settled(canvas);
  const projects = () =>
    canvas
      .describe()
      .projects.map((p) => p.name)
      .sort();
  // A project quiet for a day is left out, with a note; a project with no agents has no town.
  expect(projects()).toEqual(["docs-site", "harbor-app", "tiny-tool"]);
  expect(canvas.describe().agents.map((a) => a.id)).toEqual(
    expect.arrayContaining(["lead", "sub-a", "sub-b"]),
  );
  await shot("town-day");
  // A shipped PR stays in its town as a finished building.
  for (const id of ["pr:harbor-app#99", "pr:docs-site#7"])
    expect(canvas.debug().items).toContainEqual(
      expect.objectContaining({ id, kind: "pr", building: false }),
    );
  const note = canvas.parentElement!.querySelector<HTMLElement>("[data-village-quiet]")!;
  expect(note.textContent).toContain("1 quiet project hidden");
  note.querySelector("button")!.click();
  await vi.waitFor(
    () => expect(projects()).toEqual(["docs-site", "harbor-app", "old-town", "tiny-tool"]),
    slow,
  );
  expect(
    view.screen.getByRole("checkbox", { name: "Hide quiet projects", includeHidden: true }),
  ).toBeDefined();
  expect(localStorage.getItem("va.hideQuiet")).toBe("false");
});

it("[parity:C1] says how villagers arrive while no agent has been found", async () => {
  setup();
  const nothing = { ...paritySnapshot(), agents: [], projects: [] };
  await using view = await mount({ snapshot: () => nothing });
  await expect.element(view.screen.getByText("No agents found yet.")).toBeVisible();
  expect(view.screen.container.textContent).toContain("Start a session and its villager moves in");
});

it("[parity:C3] badges every status, hides resting villagers indoors and clears a read notice", async () => {
  setup();
  await using view = await mount();
  const canvas = await view.canvas();
  await settled(canvas);
  await zoomIn(canvas);
  const kinds = () =>
    Object.fromEntries(canvas.describe().badges.map((b) => [b.id, b.kind] as const));
  await vi.waitFor(
    () =>
      expect(kinds()).toMatchObject({
        "needs-you": "need",
        errored: "error",
        prompted: "click",
        waiting: "wait",
        lead: "build",
        noticed: "note",
      }),
    slow,
  );
  expect(canvas.describe().agents.find((a) => a.id === "resting")?.rect).toBeNull();
  await shot("badges");
  const at = centre(canvas, "noticed");
  pointer(canvas, "pointerdown", at.x, at.y);
  pointer(canvas, "pointerup", at.x, at.y);
  await vi.waitFor(() => expect(kinds().noticed).toBe("build"), slow);
});

it("[parity:C4] syncs selection, opens the menu on right click and shows every name on Alt", async () => {
  setup();
  await using view = await mount({ panel: "docked" });
  const canvas = await view.canvas();
  await settled(canvas);
  await zoomIn(canvas);
  const at = centre(canvas, "errored");
  pointer(canvas, "pointerdown", at.x, at.y);
  pointer(canvas, "pointerup", at.x, at.y);
  expect(usePanelStore.getState().selectedId).toBe("errored");
  expect(location.hash).toBe("#agent=errored");
  usePanelStore.getState().selectAgent("waiting");
  await vi.waitFor(() => expect(canvas.describe().selected).toBe("waiting"));
  const names = () => labels(canvas).filter((node) => node.classList.contains("tag"));
  const before = names().length;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
  await vi.waitFor(() => expect(names().length).toBeGreaterThan(before + 4), slow);
  expect(names().map((n) => n.textContent)).toEqual(expect.arrayContaining(["lead", "starred"]));
  await shot("alt-names");
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
  await vi.waitFor(() => expect(names().length).toBeLessThanOrEqual(before + 1), slow);
  const offered = vi.fn();
  window.addEventListener("agentville:menu", offered);
  const target = centre(canvas, "waiting");
  const bounds = canvas.getBoundingClientRect();
  canvas.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left + target.x,
      clientY: bounds.top + target.y,
    }),
  );
  window.removeEventListener("agentville:menu", offered);
  expect((offered.mock.calls[0]![0] as CustomEvent).detail.id).toBe("waiting");
  await expect.element(page.getByRole("menu")).toBeVisible();
});

it("[parity:C5] steps the zoom ladder, pans, recentres, flies to an island and remembers the camera", async () => {
  setup();
  {
    await using view = await mount();
    const canvas = await view.canvas();
    await settled(canvas);
    const camera = () => canvas.describe().camera;
    const home = camera();
    button(canvas, "Zoom in").click();
    await vi.waitFor(() => expect(camera().z).toBeGreaterThan(home.z), slow);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "0" }));
    await vi.waitFor(() => expect(camera().z).toBe(home.z), slow);
    for (let i = 0; i < 12; i++) button(canvas, "Zoom out").click();
    await vi.waitFor(() => expect(camera().z).toBeLessThan(1), slow);
    await settled(canvas);
    await shot("map");
    // A click on an island at Map zoom flies to it.
    const sign = canvas.describe().labels.find((l) => l.text === "docs-site")!;
    pointer(canvas, "pointerdown", sign.x, sign.y + 20);
    pointer(canvas, "pointerup", sign.x, sign.y + 20);
    await vi.waitFor(() => expect(camera().z).toBe(2), slow);
    const flown = camera();
    pointer(canvas, "pointerdown", 400, 400);
    pointer(canvas, "pointermove", 460, 430);
    pointer(canvas, "pointerup", 460, 430);
    await vi.waitFor(() => expect(camera().x).not.toBe(flown.x), slow);
  }
  const saved = JSON.parse(localStorage.getItem("va.cam.e2")!) as { x: number; z: number };
  await using again = await mount();
  const canvas = await again.canvas();
  expect(canvas.describe().camera.z).toBe(saved.z);
  // describe() rounds the camera to a tenth of a tile.
  expect(canvas.describe().camera.x).toBeCloseTo(saved.x, 1);
});

async function brightness(canvas: HTMLCanvasElement) {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) total += data[i]! + data[i + 1]! + data[i + 2]!;
  return total / (data.length / 4) / 3;
}

it("[parity:C6] darkens at night and keeps ambient life moving", async () => {
  setup();
  let day = 0;
  {
    await using view = await mount();
    const canvas = await view.canvas();
    await settled(canvas);
    day = await brightness(canvas);
    const frames = canvas.describe().loop.frames;
    await vi.waitFor(() => expect(canvas.describe().loop.frames).toBeGreaterThan(frames + 3), slow);
  }
  localStorage.clear();
  await using view = await mount({ now: NIGHT });
  const canvas = await view.canvas();
  await settled(canvas);
  expect(await brightness(canvas)).toBeLessThan(day * 0.8);
  await shot("town-night");
});

it("[parity:C7] grows a town's tier and ground as its project does more work", async () => {
  setup();
  let now = paritySnapshot();
  await using view = await mount({ snapshot: () => now });
  const canvas = await view.canvas();
  await settled(canvas);
  const town = () => canvas.debug().villages.find((v) => v.name === "docs-site")!;
  const area = () => {
    const { w, h } = canvas.describe().projects.find((p) => p.name === "docs-site")!.tiles;
    return w * h;
  };
  const before = { tier: town().tier, area: area() };
  // Months of work later.
  now = {
    ...now,
    projects: now.projects.map((p) =>
      p.name === "docs-site" ? { ...p, agentsEver: 200, transcriptBytes: 4_000_000_000 } : p,
    ),
  };
  await vi.waitFor(() => expect(town().tier).toBeGreaterThan(before.tier), slow);
  await vi.waitFor(() => expect(area()).toBeGreaterThan(before.area), slow);
  await shot("grown");
});

// What the village saved as retired from a city, by the package's own layout record.
const retiredHomes = () =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith("va.engine2.world"))
    .flatMap((key) => {
      const { retired } = JSON.parse(localStorage.getItem(key)!) as {
        retired?: Record<string, { a: Record<string, unknown> }>;
      };
      return Object.entries(retired ?? {}).map(
        ([city, plan]) => [city, Object.keys(plan.a).length] as const,
      );
    });

it("[parity:C10] retires long-idle homes past the city cap set in the village menu", async () => {
  setup();
  localStorage.setItem("va.hideQuiet", "false");
  {
    await using view = await mount();
    const canvas = await view.canvas();
    await settled(canvas);
    const input = view.screen.container.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(input.value).toBe("40");
    expect(retiredHomes()).toEqual([]);
    // Typed as a user would, so the menu itself saves it. A city houses at most two resting
    // villagers, so one is the cap that bites.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(localStorage.getItem("va.cityCap")).toBe("1");
  }
  await using view = await mount();
  await settled(await view.canvas());
  // One home a minute in the city over its cap, as the package thins it.
  await vi.waitFor(() => expect(retiredHomes()).toEqual([["old-town", 1]]), slow);
});

it("[parity:C16] peeks at the village in a remembered, resizable column beside the full panel", async () => {
  setup();
  const column = (container: HTMLElement) =>
    container.ownerDocument.querySelector<HTMLElement>("[data-village-peek]");
  {
    await using view = await mount({ panel: "full" });
    const toggle = view.screen.getByRole("button", { name: "Peek at the village" });
    await toggle.click();
    const canvas = await view.canvas();
    await settled(canvas);
    const peek = column(view.screen.container)!;
    const panel = view.screen.container.querySelector<HTMLElement>("#panel")!;
    // Beside the panel, not over it.
    expect(panel.getBoundingClientRect().right).toBeLessThanOrEqual(
      peek.getBoundingClientRect().left + 1,
    );
    expect(Math.round(peek.getBoundingClientRect().width)).toBe(380);
    expect(canvas.describe().loop.fps).toBe(0);
    await shot("peek");
    const grip = peek.querySelector<HTMLElement>('[role="separator"]')!;
    grip.focus();
    grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await vi.waitFor(() => expect(Math.round(peek.getBoundingClientRect().width)).toBe(396));
    expect(localStorage.getItem("va.peekW")).toBe("396");
    expect(JSON.parse(localStorage.getItem("va.peek")!)).toEqual({ full: true });
  }
  await using view = await mount({ panel: "full" });
  const canvas = await view.canvas();
  const peek = column(view.screen.container)!;
  expect(Math.round(peek.getBoundingClientRect().width)).toBe(396);
  canvas.focus();
  canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await vi.waitFor(() => expect(column(view.screen.container)).toBeNull());
  // The panel stays full: Esc went to the peek only.
  expect(usePanelStore.getState().panelMode).toBe("full");
  await expect
    .element(view.screen.getByRole("button", { name: "Peek at the village" }))
    .toHaveFocus();
});

// Every top-bar control is the thing under the pointer, across its whole width.
function coveredControls(container: HTMLElement) {
  const controls = [
    ...container.querySelectorAll<HTMLElement>(
      "header :is(button, a, summary, input, select, [role=button]), #btn-full",
    ),
  ].filter((control) => control.checkVisibility() && control.getBoundingClientRect().width > 0);
  expect(controls.length).toBeGreaterThan(1);
  return controls.flatMap((control) => {
    const box = control.getBoundingClientRect();
    const hidden = [0.1, 0.5, 0.9].some((at) => {
      const x = box.left + box.width * at;
      const y = box.top + box.height / 2;
      return !control.contains(document.elementFromPoint(x, y));
    });
    return hidden ? [control.outerHTML.slice(0, 160)] : [];
  });
}

it.each([1440, 1024, 800])(
  "[parity:C16] covers no top-bar control with the peek at %i px",
  async (width) => {
    setup();
    await using view = await mount({ panel: "full" });
    await page.viewport(width, 900);
    const toggle = view.screen.getByRole("button", { name: "Peek at the village" });
    await expect.element(toggle).toBeVisible();
    await shot("topbar-" + width);
    await vi.waitFor(() => expect(coveredControls(view.screen.container)).toEqual([]), slow);
    await toggle.click();
    await settled(await view.canvas());
    await vi.waitFor(() => expect(coveredControls(view.screen.container)).toEqual([]), slow);
    await shot("peek-" + width);
    await view.screen.getByRole("button", { name: "Hide the village" }).click();
    await expect.element(toggle).toBeVisible();
  },
);

it.each([1440, 1024, 800])(
  "[parity:C16] never lies over the browser panel, the gateway pop-up or the top bar at %i px",
  async (width) => {
    setup();
    await using view = await mount({ panel: "full", mail: true });
    await page.viewport(width, width === 800 ? 600 : 700);
    const toggle = view.screen.getByRole("button", { name: "Peek at the village" });
    await view.screen.getByRole("button", { name: /^Browser/ }).click();
    const controls = () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          "header :is(button, summary), aside[aria-label=Browser] :is(button, input), #gw-popup :is(button, select, textarea)",
        ),
      ].filter((node) => node.checkVisibility());
    await vi.waitFor(() => {
      expect(
        document.querySelector("aside[aria-label=Browser] [aria-label='Close browser']"),
      ).toBeTruthy();
      expect(document.querySelector("#gw-popup button")).toBeTruthy();
    }, slow);
    const peek = toggle.element();
    const underPeek = controls().filter((control) => {
      if (control === peek) return false;
      const box = control.getBoundingClientRect();
      return [0.1, 0.5, 0.9].some((at) =>
        peek.contains(
          document.elementFromPoint(box.left + box.width * at, box.top + box.height / 2),
        ),
      );
    });
    expect(underPeek.map((node) => node.outerHTML.slice(0, 120))).toEqual([]);
    await shot("panels-" + width);
  },
);

it("[parity:C4] makes room for the village on Show in village from the full panel", async () => {
  setup();
  await using view = await mount({ panel: "full" });
  await view.screen.getByRole("button", { name: "Peek at the village" }).click();
  const canvas = await view.canvas();
  await settled(canvas);
  history.replaceState(history.state, "", "#agent=errored");
  window.dispatchEvent(new Event("agentville:reveal"));
  await vi.waitFor(() => expect(usePanelStore.getState().panelMode).toBe("docked"));
  const again = await view.canvas();
  await vi.waitFor(() => expect(again.describe().selected).toBe("errored"), slow);
});

// Village test findings (F2, F3, F6) and the cases the tester did not reach.
it("[parity:C4] village finding F2: keeps the whole top bar inside an 800 px window", async () => {
  setup();
  await using view = await mount({ panel: "full", width: 800, left: 256 });
  await vi.waitFor(() => expect(view.screen.container.textContent).toContain("Building"), slow);
  await shot("topbar-800-sidebar");
  await vi.waitFor(() => {
    const outside = [...view.screen.container.querySelectorAll<HTMLElement>("header *")]
      .filter((node) => node.checkVisibility() && node.getBoundingClientRect().right > 801)
      .map((node) => node.outerHTML.slice(0, 120));
    expect(outside).toEqual([]);
    expect(coveredControls(view.screen.container)).toEqual([]);
  }, slow);
});

it("[parity:C3] village finding F3: signs show an icon and colour per status, long names stay short", async () => {
  setup();
  await using view = await mount();
  const canvas = await view.canvas();
  await settled(canvas);
  const plate = () => labels(canvas).find((n) => n.textContent?.startsWith("harbor-app"))!;
  await vi.waitFor(() => expect(plate().querySelectorAll("i svg.px").length).toBe(3), slow);
  const colours = [...plate().querySelectorAll("svg.px")].map(
    (node) => getComputedStyle(node).color,
  );
  expect(new Set(colours).size).toBe(3);
  await shot("signs");
  await zoomIn(canvas);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
  await vi.waitFor(() => {
    const long = labels(canvas).find((n) => n.textContent?.startsWith("a-very-long"))!;
    expect(long.getBoundingClientRect().width).toBeLessThanOrEqual(221);
    expect(getComputedStyle(long).textOverflow).toBe("ellipsis");
  }, slow);
  await shot("long-name");
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
});

const rgb = (colour: string) => {
  const context = document.createElement("canvas").getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, 1, 1);
  context.fillStyle = colour;
  context.fillRect(0, 0, 1, 1);
  return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), (part) => {
    const c = part / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
};
const luminance = ([r, g, b]: number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

it("[parity:C3] village finding F6: the needs-a-click line is readable in the light theme", async () => {
  setup();
  document.documentElement.classList.remove("dark");
  await using view = await mount({ panel: "full" });
  const line = await vi.waitFor(() => {
    const node = view.screen.container.querySelector<HTMLElement>('#panel [data-av-tone="prompt"]');
    if (!node) throw new Error("Waiting for the row");
    return node;
  }, slow);
  let row: HTMLElement = line;
  while (getComputedStyle(row).backgroundColor === "rgba(0, 0, 0, 0)") row = row.parentElement!;
  const text = luminance(rgb(getComputedStyle(line).color));
  const behind = luminance(rgb(getComputedStyle(row).backgroundColor));
  expect((Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05)).toBeGreaterThan(4.5);
  await shot("prompt-light");
});

it("[parity:C6] redraws in another world and remembers it", async () => {
  setup();
  await using view = await mount();
  const canvas = await view.canvas();
  await settled(canvas);
  const picker = view.screen.container.querySelector<HTMLSelectElement>("select")!;
  const before = await brightness(canvas);
  const other = [...picker.options].find((o) => o.value === "agentville.frost")!;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(
    picker,
    other.value,
  );
  picker.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.waitFor(() => expect(localStorage.getItem("va.world.mod")).toBe('"agentville.frost"'));
  const next = await view.canvas();
  await settled(next);
  expect(Math.abs((await brightness(next)) - before)).toBeGreaterThan(3);
  await shot("world-frost");
});

it("[parity:C6] holds the town still under reduced motion", async () => {
  setup();
  const original = window.matchMedia.bind(window);
  using _motion = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = original(query);
    if (query.includes("prefers-reduced-motion"))
      Object.defineProperty(list, "matches", { value: true });
    return list;
  });
  await using view = await mount();
  const canvas = await view.canvas();
  await settled(canvas);
  // No animation rate at all: the loop's own contract for a still town.
  expect(canvas.describe().loop.fps).toBe(0);
});
