import { createVillage, listWorlds } from "@matthxie/switchboard-city";
import small from "@matthxie/switchboard-city/fixtures/engine/harbour-3.json";
import medium from "@matthxie/switchboard-city/fixtures/engine/harbour-6.json";
import large from "@matthxie/switchboard-city/fixtures/engine/harbour-10.json";
import full from "@matthxie/switchboard-city/fixtures/engine/harbour.json";
import city from "@matthxie/switchboard-city/fixtures/engine/city-cap.json";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { initialWorld, WorldOptions } from "../worlds/WorldPicker";
import { inTheme, lowestContrast } from "../panel/contrast.fixture";
import { replaySnapshot } from "../village/replay.fixture";
import { DockSheet } from "./DockSheet";
import "../../index.css";

type Box = { x: number; y: number; w: number; h: number };
type Debug = {
  world: string;
  dock: {
    tier: number;
    rect: Box;
    berths: unknown[];
    sails: unknown[];
    walkers: { carry: boolean }[];
    lights: { tx: number; ty: number }[];
    cx: number;
    foot: number;
  };
  hits: { kind: string; cx: number; cy: number; id: string }[];
  labels: { cls: string; text: string }[];
  villages: { name: string; tier: number; cap: number; block: Box }[];
  sprites?: { pending: number; queued: number; groundPending: number };
};

function mount(fixture: { name: string }, query = "total=0", cap = 40) {
  const root = document.createElement("div");
  root.style.cssText = "position:fixed;inset:0;width:1200px;height:800px";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "width:100%;height:100%";
  const labels = document.createElement("div");
  const quietNote = document.createElement("div");
  root.append(canvas, labels, quietNote);
  document.body.append(root);
  const openPanel = vi.fn();
  const options = {
    elements: { root, canvas, labels, quietNote },
    store: {
      get: (key: string, fallback: unknown) => (key === "va.cityCap" ? cap : fallback),
      set: vi.fn(),
    },
    world: "agentville.fantasy",
    fps: 0,
    moverFps: 0,
    assetsBase: "/village-art/",
    dev: {
      search: "?debug&t=120&fixture=" + fixture.name + "&" + query,
      fixtureUrl: () => "data:application/json," + encodeURIComponent(JSON.stringify(fixture)),
    },
  };
  const village = createVillage(
    {
      visible: () => true,
      select: vi.fn(),
      menu: vi.fn(),
      activate: vi.fn(),
      showQuiet: vi.fn(),
      openPanel,
    },
    options,
  ) as ReturnType<typeof createVillage> & {
    debug(): Debug;
    dev: { step(seconds: number): Debug };
    setCamera(camera: { v: 2; x: number; y: number; z: number }): void;
  };
  return {
    canvas,
    openPanel,
    village,
    ready: async () => {
      await vi.waitFor(() => expect(canvas.dataset.engine).toBe("ready"), { timeout: 10000 });
      return village.debug();
    },
    [Symbol.dispose]() {
      village.destroy();
      root.remove();
    },
  };
}

function fleet(count: number) {
  return {
    ...full,
    dock: {
      ...full.dock,
      loading: Array.from({ length: count }, (_, index) => ({
        ...full.dock.loading[0]!,
        href: "https://example.invalid/dock/pull/" + (1000 + index),
      })),
    },
  };
}

it.each([
  [small, 1, 4, 3],
  [medium, 2, 12, 6],
  [large, 3, 16, 10],
  [full, 4, 30, 16],
  [fleet(21), 5, 30, 21],
  [fleet(31), 6, 30, 31],
  [fleet(46), 7, 30, 46],
] as const)(
  "[parity:C11] $0.name grows to tier $1 with $3 loading PRs",
  async (fixture, tier, berths, ships) => {
    using view = mount(fixture);
    const { dock, world } = await view.ready();
    expect(world).toBe("agentville.fantasy");
    expect(dock.tier).toBe(tier);
    expect(dock.berths.length).toBeGreaterThanOrEqual(berths);
    expect(dock.sails).toHaveLength(ships);
  },
);

it("[parity:C11] lifetime deliveries keep a small load at tier four", async () => {
  using view = mount(small, "");
  expect((await view.ready()).dock.tier).toBe(4);
});

it("[parity:C12] porters carry crates to the lit harbour even at rank one", async () => {
  using view = mount(full, "total=0&level=1&night=1");
  const { dock } = await view.ready();
  expect(dock.tier).toBe(4);
  const r = dock.rect;
  expect(
    dock.lights.some(
      ({ tx, ty }) => tx >= r.x - 4 && tx <= r.x + r.w + 4 && ty >= r.y - 4 && ty <= r.y + r.h + 4,
    ),
  ).toBe(true);
  const carrying = () => view.village.dev.step(5).dock.walkers.some((w) => w.carry);
  expect(Array.from({ length: 36 }).some(carrying)).toBe(true);
});

it("[parity:C13] a tagged ship opens its own PR in the live dock sheet", async () => {
  using view = mount(medium);
  const { dock } = await view.ready();
  view.village.setCamera({ v: 2, x: dock.cx, y: dock.foot, z: 3 });
  await vi.waitFor(
    () =>
      expect(
        view.village.debug().labels.some((l) => l.cls === "tag prt" && /#\d+/.test(l.text)),
      ).toBe(true),
    { timeout: 5000 },
  );
  const hit = view.village.debug().hits.find((h) => h.kind === "ship")!;
  const bounds = view.canvas.getBoundingClientRect();
  for (const type of ["pointerdown", "pointerup"])
    view.canvas.dispatchEvent(
      new PointerEvent(type, { clientX: bounds.left + hit.cx, clientY: bounds.top + hit.cy }),
    );
  const href = medium.dock.loading.find((x) =>
    x.href.endsWith("/pull/" + hit.id.split("#").at(-1)),
  )!.href;
  expect(view.openPanel).toHaveBeenCalledWith(href);
  const payload = replaySnapshot();
  const ship = { repo: "demo/dock", agentId: null, agentName: null };
  const summary = {
    ...medium.dock,
    loading: medium.dock.loading.map((x) => ({
      ...x,
      ...ship,
      id: x.href.split("/").at(-1),
      checks: { passed: 1, failed: 1, pending: 0 },
    })),
    sailed: medium.dock.sailed.map((x) => ({ ...x, ...ship, id: x.href.split("/").at(-1) })),
  };
  const original = window.fetch.bind(window);
  using _request = vi
    .spyOn(window, "fetch")
    .mockImplementation((url, init) =>
      String(url) === "/api/agentville/agents"
        ? Promise.resolve(Response.json({ ...payload, dock: summary }))
        : original(url, init),
    );
  await using screen = await render(<DockSheet href={href} close={vi.fn()} select={vi.fn()} />);
  const dialog = screen.container.querySelector("dialog")!;
  expect(dialog.open).toBe(true);
  await vi.waitFor(() =>
    expect(dialog.querySelector('[aria-current="true"]')?.textContent).toContain(
      "#" + href.split("/").at(-1),
    ),
  );
  expect(dialog.querySelector("p")?.textContent).toMatch(
    /^6 loading · \d+ delivered today · 126 delivered in all · Dock level 4$/,
  );
  expect(dialog.querySelectorAll("li")).toHaveLength(12);
  expect(dialog.textContent).toContain("Checks failing");
  for (const theme of ["light", "dark"] as const) {
    using _theme = inTheme(theme);
    const { ratio, text } = await lowestContrast(dialog);
    expect(ratio, `${theme}: ${text}`).toBeGreaterThan(4.5);
  }
});

it.each([
  [40, 47],
  [0, 65],
])("[parity:C18] city cap %i plans %i lots", async (cap, expected) => {
  using view = mount(city, "night=0", cap);
  const town = (await view.ready()).villages.find((v) => v.name === "citadel")!;
  expect(town.cap).toBe(expected);
  if (cap === 40) {
    expect(town.tier).toBe(3);
    const { x, y, w, h } = town.block;
    expect(w * h).toBeLessThanOrEqual(58 * 43);
    view.village.setCamera({ v: 2, x: x + w / 2, y: y + h / 2, z: 1 });
    view.village.dev.step(0);
    view.village.setFps(0); // a step drops the frame that was due, and without one the rest is never drawn
    await vi.waitFor(
      () => {
        const sprites = view.village.debug().sprites;
        expect(sprites && (sprites.pending || sprites.queued || sprites.groundPending)).toBeFalsy();
      },
      { timeout: 10000 },
    );
    const shot = await page.screenshot({ base64: true, save: false });
    expect(shot.length).toBeGreaterThan(0);
  }
});

it("[parity:C18] offers the bundled worlds but Dusk, unless it is the one in use", async () => {
  const offered = [
    "agentville.base",
    "agentville.fantasy",
    "agentville.frost",
    "matthxie.cyberpunk",
  ];
  expect(listWorlds().map((w) => w.id)).toEqual(
    expect.arrayContaining([...offered, "agentville.dusk"]),
  );
  {
    using _stored = vi.spyOn(Storage.prototype, "getItem").mockReturnValue('"missing"');
    expect(initialWorld()).toBe("agentville.fantasy");
  }
  const options = async (world: string) => {
    await using screen = await render(<WorldOptions world={world} change={vi.fn()} />);
    const select = screen.container.querySelector("select")!;
    expect(select.value).toBe(world);
    return Array.from(select.options, (option) => option.value);
  };
  expect((await options("agentville.fantasy")).toSorted()).toEqual(offered);
  using _chosen = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation((key) => (key === "va.world.mod" ? '"agentville.dusk"' : null));
  expect(initialWorld()).toBe("agentville.dusk");
  expect(await options("agentville.dusk")).toContain("agentville.dusk");
});
