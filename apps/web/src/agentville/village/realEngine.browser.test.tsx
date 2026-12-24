/** The village page beside the vendored engine: the same drawing, and the engine's own fleet. */
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { createEngine } from "../../../../../packages/agentville-engine/upstream/web/src/village-engine.js";
import { usePanelStore } from "../panel/panelStore";
import { paritySnapshot } from "./parity.fixture";
import {
  type Canvas,
  atRest,
  centre,
  labels,
  mount,
  pixelsOf,
  pointer,
  settled,
  setup,
  slow,
  zoomIn,
} from "./testing/mountVillage";

// The engine's own village page over the fleet, with its `?citystyle=` when a building family is
// forced on every project.
async function engineVillage(fleet: ReturnType<typeof paritySnapshot>, ours: Canvas, family = -1) {
  const box = ours.getBoundingClientRect();
  const page = document.createElement("div");
  page.id = "village";
  page.style.cssText = `position:fixed;left:0;top:0;width:${box.width}px;height:${box.height}px`;
  page.innerHTML = `<canvas id="cv" style="position:absolute;inset:0;width:100%;height:100%"></canvas><div id="labels"></div><div id="quiet-note"></div>`;
  document.body.append(page);
  const url = location.href;
  if (family >= 0) history.replaceState(history.state, "", "?citystyle=" + family);
  const village = createEngine({
    S: {
      data: fleet,
      agents: fleet.agents,
      byId: new Map(fleet.agents.map((a) => [a.id, a])),
      hideQuiet: true,
      reduceMotion: true,
      panel: "collapsed",
    },
    select() {},
    activate() {},
    setHideQuiet() {},
  });
  history.replaceState(history.state, "", url);
  village.update();
  const canvas = Object.assign(page.querySelector("canvas")!, village) as unknown as Canvas;
  await atRest(canvas);
  while (canvas.describe().camera.z < ours.describe().camera.z) village.key("+");
  await atRest(canvas);
  expect(canvas.describe().camera).toEqual(ours.describe().camera);
  return {
    canvas,
    [Symbol.dispose]() {
      village.destroy();
      page.remove();
    },
  };
}

it("[parity:C7] builds each project in its own architecture, as the engine does", async () => {
  setup();
  localStorage.setItem("agentville.still", "true");
  await using view = await mount();
  const ours = await view.canvas();
  await settled(ours);
  await zoomIn(ours);
  const fleet = paritySnapshot();
  const projects = ["harbor-app", "docs-site", "tiny-tool"].map((name) => {
    const homes = ours.debug().items.filter((i) => i.kind === "home" && i.village === name);
    expect(homes.length).toBeGreaterThan(0);
    return { name, homes: homes.map((home) => ({ home, drawn: pixelsOf(ours, home, 60).data })) };
  });
  const share = (drawn: Uint8ClampedArray, other: Uint8ClampedArray) => {
    let same = 0;
    for (let i = 0; i < drawn.length; i += 4)
      if (Math.abs(drawn[i]! - other[i]!) + Math.abs(drawn[i + 1]! - other[i + 1]!) < 9) same++;
    return same / (drawn.length / 4);
  };
  // The projects whose every home looks the same in the engine's drawing.
  const alike = (theirs: Canvas) =>
    projects.flatMap(({ name, homes }) =>
      // Animals may stand elsewhere in front of a home.
      homes.every(({ home, drawn }) => share(drawn, pixelsOf(theirs, home, 60).data) > 0.9)
        ? [name]
        : [],
    );
  // For a failure, which was seen once and never again: what stood there in either drawing.
  const looks = (data: Uint8ClampedArray) => {
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < data.length; i++) sum[i % 4]! += data[i]!;
    return `rgba(${sum.map((value) => Math.round((value * 4) / data.length))})`;
  };
  const compared = (theirs: Canvas) =>
    projects
      .flatMap(({ name, homes }) =>
        homes.map(({ home, drawn }) => {
          const other = pixelsOf(theirs, home, 60).data;
          const percent = Math.round(share(drawn, other) * 100);
          return `${name}: ${percent}% alike, ours ${looks(drawn)}, the engine's ${looks(other)}`;
        }),
      )
      .join("\n");
  {
    using engine = await engineVillage(fleet, ours);
    expect(alike(engine.canvas), compared(engine.canvas)).toEqual([
      "harbor-app",
      "docs-site",
      "tiny-tool",
    ]);
  }
  // With one building family forced on every project, only the projects of that family still match.
  const families = ["timber", "mediterranean", "stone", "alpine", "canal", "thatch"];
  const built: Record<string, string[]> = {};
  for (const [i, family] of families.entries()) {
    using engine = await engineVillage(fleet, ours, i);
    built[family] = alike(engine.canvas);
  }
  expect(built).toEqual({
    timber: ["docs-site"],
    mediterranean: ["tiny-tool"],
    stone: ["harbor-app"],
    alpine: [],
    canal: [],
    thatch: [],
  });
});

type Fleet = {
  agents: { id: string; project: string; bucket: string; hidden?: boolean; notice?: object }[];
};
let ids: Record<string, string>;
const real = async (path: string, body?: object) => {
  const reply = await fetch("/__test-engine" + path, {
    ...(body && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  expect(reply.status).toBe(200);
  return (await reply.json()) as unknown;
};
const fleet = async () => (await real("/api/agents")) as Fleet;
const claude = (name: string) => "claude-code:" + ids[name];
// One town for every run: the engine keeps none until a page saves one.
async function engineSetup() {
  setup();
  ids = (await real("/start")) as Record<string, string>;
  localStorage.setItem("va.engine2.seed", "1234567");
}

// Selects a villager. Another may walk past in front of it, so it tries until this one is hit.
const click = (canvas: Canvas, id: string) =>
  vi.waitFor(() => {
    const at = centre(canvas, id);
    pointer(canvas, "pointerdown", at.x, at.y);
    pointer(canvas, "pointerup", at.x, at.y);
    expect(usePanelStore.getState().selectedId).toBe(id);
  }, slow);

it("[parity:C1] real engine: a town per project, with every agent it reports", async () => {
  await engineSetup();
  await using view = await mount({ engine: true });
  const canvas = await view.canvas();
  await settled(canvas);
  const { agents } = await fleet();
  expect(agents.length).toBeGreaterThan(10);
  const names = (list: { id: string; project: string | null }[]) =>
    list.map((a) => a.project + " " + a.id).sort();
  expect(names(canvas.describe().agents)).toEqual(names(agents));
  expect(
    canvas
      .describe()
      .projects.map((p) => p.name)
      .sort(),
  ).toEqual(["codex-app", "demo-app"]);
  // Leads and solos have homes; subagents live with their lead.
  const housed = canvas.debug().items.flatMap((i) => (i.kind === "home" ? [i.agentId] : []));
  expect(housed).toContain(claude("leadBuilding"));
  expect(housed).not.toContain(claude("leadBuilding") + ":sub:worker");
  // The finished lead's PR stands as a building; the working lead's is still a building site.
  const prs = canvas.debug().items.filter((i) => i.kind === "pr");
  expect(Object.fromEntries(prs.map((i) => [i.id, i.building]))).toEqual({
    "pr:demo-app#101": true,
    "pr:demo-app#99": false,
  });
});

it("[parity:C3] real engine: badges follow each agent's state, and a read notice clears there too", async () => {
  await engineSetup();
  await real("/api/notify", { session: ids.leadBuilding, message: "look here" });
  const notice = async () =>
    (await fleet()).agents.find((a) => a.id === claude("leadBuilding"))!.notice;
  expect(await notice()).toBeTruthy();
  await using view = await mount({ engine: true });
  const canvas = await view.canvas();
  await settled(canvas);
  await zoomIn(canvas);
  const kinds = () =>
    Object.fromEntries(canvas.describe().badges.map((b) => [b.id, b.kind] as const));
  await vi.waitFor(
    () =>
      expect(kinds()).toMatchObject({
        [claude("soloError")]: "error",
        [claude("leadBlocked")]: "need",
        [claude("leadCi")]: "wait",
        [claude("leadBuilding")]: "note",
        [claude("leadBuilding") + ":sub:worker"]: "build",
        ["codex:" + ids.codexRunning]: "build",
      }),
    slow,
  );
  // Done for the day: indoors.
  expect(canvas.describe().agents.find((a) => a.id === claude("leadDone"))?.rect).toBeNull();
  await click(canvas, claude("leadBuilding"));
  await vi.waitFor(() => expect(kinds()[claude("leadBuilding")]).toBe("build"), slow);
  await vi.waitFor(async () => expect(await notice()).toBeFalsy(), slow);
});

it("[parity:C4] real engine: selection both ways, the menu and name tags", async () => {
  await engineSetup();
  await using view = await mount({ engine: true, panel: "docked" });
  const canvas = await view.canvas();
  await settled(canvas);
  await zoomIn(canvas);
  await click(canvas, claude("soloError"));
  expect(decodeURIComponent(location.hash)).toBe("#agent=" + claude("soloError"));
  const row = () =>
    view.screen.container.querySelector<HTMLElement>(
      `[data-av-row][data-id="${claude("soloTurn")}"]`,
    );
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  row()!.click();
  await vi.waitFor(() => expect(canvas.describe().selected).toBe(claude("soloTurn")), slow);
  await settled(canvas);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
  await vi.waitFor(
    () =>
      expect(labels(canvas).flatMap((l) => (l.classList.contains("tag") ? [l.textContent] : [])))
        // Names as the engine reads them from each session.
        .toEqual(expect.arrayContaining(["Big Boss", "API Lead"])),
    slow,
  );
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
  const target = centre(canvas, claude("soloTurn"));
  const bounds = canvas.getBoundingClientRect();
  canvas.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left + target.x,
      clientY: bounds.top + target.y,
    }),
  );
  await expect.element(page.getByRole("menu")).toBeVisible();
});

it("[parity:C16] real engine: the peek shows the same fleet beside the full panel", async () => {
  await engineSetup();
  await using view = await mount({ engine: true, panel: "full" });
  await view.screen.getByRole("button", { name: "Peek at the village" }).click();
  const peek = () => document.querySelector<HTMLElement>("[data-village-peek]")!;
  await vi.waitFor(() => expect(peek()).not.toBeNull());
  const canvas = await view.canvas();
  await settled(canvas);
  expect(peek().contains(canvas)).toBe(true);
  expect(canvas.checkVisibility()).toBe(true);
  expect(view.screen.container.querySelector("#panel")!.getBoundingClientRect().right).toBeLessThan(
    peek().getBoundingClientRect().left + 1,
  );
  const { agents } = await fleet();
  expect(
    canvas
      .describe()
      .agents.map((a) => a.id)
      .sort(),
  ).toEqual(agents.map((a) => a.id).sort());
  expect(canvas.describe().projects.map((p) => p.name)).toContain("demo-app");
});
