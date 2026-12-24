import { expect, it, vi } from "vite-plus/test";
import { openAgentMenu } from "../menu/events";
import { closeAgentTerminal, openAgentTerminal, resetMux } from "../mux/store";
import { usePanelStore } from "../panel/panelStore";
import { configureTerminals, resetTerminals } from "../terminal/registry";
import { createFakeEngine } from "../terminal/testing/fakeEngine";
import { paritySnapshot } from "./parity.fixture";
import {
  button,
  type Canvas,
  labels,
  mount,
  setup,
  settled,
  shot,
  slow,
  zoomIn,
} from "./testing/mountVillage";

const agent = { id: "errored", name: "errored" };
// A fleet the size of a busy one: its town takes many frames to build.
function busy() {
  const base = paritySnapshot();
  const like = base.agents.find((a) => a.id === "waiting")!;
  const names = Array.from({ length: 12 }, (_, i) => "busy-" + i);
  return {
    ...base,
    agents: [
      ...base.agents,
      ...names.flatMap((project) =>
        Array.from({ length: 10 }, (_, i) => ({ ...like, id: `${project}-${i}`, project })),
      ),
    ],
    projects: [
      ...base.projects,
      ...names.map((name) => ({ ...base.projects[0]!, name, prs: [], agentsEver: 10 })),
    ],
  };
}
type View = Awaited<ReturnType<typeof mount>>;

/** As a person does it: the agent's menu, then "Show in village". */
async function showInVillage(id = agent.id) {
  openAgentMenu(id, { x: 20, y: 20 });
  const item = await vi.waitFor(() => {
    const node = document.querySelector<HTMLElement>('[data-av-menu] [data-cm="showvillage"]');
    if (!node) throw new Error("Waiting for the menu");
    return node;
  }, slow);
  item.click();
}
/** The village flew to the agent: 2x, the villager in the middle, its name tag showing. */
async function expectAt(view: View, id = agent.id, name = agent.name) {
  await vi.waitFor(async () => expect((await view.canvas()).describe().selected).toBe(id), slow);
  const canvas = await view.canvas();
  await settled(canvas);
  const { width, height } = canvas.getBoundingClientRect();
  await vi.waitFor(() => {
    const town = canvas.describe();
    expect(town.camera.z).toBe(2);
    const { x, y, w, h } = town.agents.find((a) => a.id === id)!.rect!;
    expect(Math.abs(x + w / 2 - width / 2)).toBeLessThan(80);
    expect(Math.abs(y + h / 2 - height / 2)).toBeLessThan(80);
    expect(labels(canvas).some((tag) => tag.textContent?.includes(name))).toBe(true);
  }, slow);
}
const fitted = (canvas: Canvas) =>
  vi.waitFor(() => expect(canvas.describe().camera.z).toBeLessThan(1), slow);

it.each([
  [1440, "docked"],
  [800, "collapsed"],
] as const)(
  "[parity:C4] Show in village flies to the agent from the full panel at %i px",
  async (width, mode) => {
    setup();
    await using view = await mount({ panel: "full", width });
    await showInVillage();
    await vi.waitFor(() => expect(usePanelStore.getState().panelMode).toBe(mode));
    await expectAt(view);
    await shot("show-full-" + width);
  },
);

it.each([1440, 800])(
  "[parity:C4] Show in village flies to the agent with the peek open at %i px",
  async (width) => {
    setup();
    await using view = await mount({ panel: "full", width });
    await view.screen.getByRole("button", { name: "Peek at the village" }).click();
    await settled(await view.canvas());
    await showInVillage();
    await expectAt(view);
  },
);

it("[parity:C4] Show in village flies to the agent when the village was seen before", async () => {
  setup();
  await using view = await mount({ panel: "docked" });
  await fitted(await view.canvas());
  usePanelStore.getState().setPanelMode("full");
  await showInVillage();
  await expectAt(view);
});

it("[parity:C4] Show in village flies to the agent after the user has moved the camera", async () => {
  setup();
  const town = busy();
  await using view = await mount({ panel: "docked", snapshot: () => town });
  const canvas = await view.canvas();
  await zoomIn(canvas);
  while (canvas.describe().camera.z >= 1) button(canvas, "Zoom out").click();
  usePanelStore.getState().setPanelMode("full");
  await showInVillage();
  await expectAt(view);
});

it("[parity:C4] Show in village flies to the same agent again", async () => {
  setup();
  await using view = await mount({ panel: "full" });
  await showInVillage();
  await expectAt(view);
  // Docked now, and the user looks at the whole island before asking again.
  button(await view.canvas(), "Recenter").click();
  await fitted(await view.canvas());
  await showInVillage();
  await expectAt(view);
  usePanelStore.getState().setPanelMode("full");
  await showInVillage();
  await expectAt(view);
});

function fakeTerminals() {
  configureTerminals({ transport: createFakeEngine().transport });
  return {
    [Symbol.dispose]: () => {
      resetMux();
      resetTerminals();
    },
  };
}
/** The terminal takes a part of the village's room, or gives it back. */
async function terminal(view: View, change: () => void) {
  const { height } = (await view.canvas()).getBoundingClientRect();
  change();
  await vi.waitFor(async () =>
    expect((await view.canvas()).getBoundingClientRect().height).not.toBe(height),
  );
}

it("a flight to an agent holds when a terminal opens and closes", async () => {
  setup();
  using _terminals = fakeTerminals();
  await using view = await mount({ panel: "docked" });
  await fitted(await view.canvas());
  await showInVillage();
  await expectAt(view);
  await terminal(view, () => openAgentTerminal(agent.id, agent.name));
  await expectAt(view);
  await terminal(view, closeAgentTerminal);
  await expectAt(view);
});

it("a flight to an agent holds when a terminal opens before it has landed", async () => {
  usePanelStore.getState().selectAgent(null);
  setup();
  using _terminals = fakeTerminals();
  await using view = await mount({ panel: "docked" });
  await fitted(await view.canvas());
  // The first click of a double click on its row flies there, the second opens the terminal.
  usePanelStore.getState().selectAgent(agent.id);
  await terminal(view, () => openAgentTerminal(agent.id, agent.name));
  await expectAt(view);
});

it("a flight to an agent leaves the view set by hand for the next visit", async () => {
  const forget = () => usePanelStore.getState().selectAgent(null);
  forget();
  setup();
  using _terminals = fakeTerminals();
  const camera = async (view: View) => (await view.canvas()).describe().camera;
  let byHand: Awaited<ReturnType<typeof camera>>;
  {
    await using view = await mount({ panel: "docked" });
    await fitted(await view.canvas());
    while ((await camera(view)).z < 2) button(await view.canvas(), "Zoom in").click();
    await settled(await view.canvas());
    byHand = await camera(view);
    await showInVillage();
    await expectAt(view);
    expect(await camera(view)).not.toEqual(byHand);
    await terminal(view, () => openAgentTerminal(agent.id, agent.name));
    await terminal(view, closeAgentTerminal);
    await expectAt(view);
  }
  forget();
  history.replaceState(history.state, "", location.pathname + location.search);
  await using again = await mount({ panel: "docked" });
  await settled(await again.canvas());
  expect(await camera(again)).toEqual(byHand);
});

it("a village nobody has moved shows the whole island beside a terminal", async () => {
  setup();
  using _terminals = fakeTerminals();
  await using view = await mount({ panel: "docked" });
  await fitted(await view.canvas());
  // Looked at an agent, then at the whole island again.
  await showInVillage();
  await expectAt(view);
  button(await view.canvas(), "Recenter").click();
  await fitted(await view.canvas());
  await settled(await view.canvas());
  const { z } = (await view.canvas()).describe().camera;
  await terminal(view, () => openAgentTerminal(agent.id, agent.name));
  await vi.waitFor(async () => expect((await view.canvas()).describe().camera.z).toBeLessThan(z));
});

it("[parity:C4] making room for the village without Show in village fits the island", async () => {
  setup();
  await using view = await mount({ panel: "full" });
  usePanelStore.getState().selectAgent(agent.id);
  usePanelStore.getState().setPanelMode("docked");
  const canvas = await view.canvas();
  await vi.waitFor(() => expect(canvas.describe().selected).toBe(agent.id), slow);
  await settled(canvas);
  expect(canvas.describe().camera.z).toBeLessThan(1);
});

it("[parity:C4] Show in village flies to the agent in a town built before its first frame", async () => {
  setup();
  const base = paritySnapshot();
  const town = {
    ...base,
    agents: base.agents.filter((a) => a.id === agent.id),
    projects: base.projects.slice(0, 1),
  };
  await using view = await mount({ panel: "full", snapshot: () => town });
  await showInVillage();
  await expectAt(view);
});

it.each(["docked", "full"] as const)(
  "[parity:C4] [parity:D13] a link to an agent flies there when the page opens with the panel %s",
  async (panel) => {
    usePanelStore.getState().selectAgent(null);
    setup();
    history.replaceState(history.state, "", "#agent=" + agent.id);
    await using view = await mount({ panel });
    if (panel === "full") {
      await vi.waitFor(() => expect(usePanelStore.getState().selectedId).toBe(agent.id), slow);
      usePanelStore.getState().setPanelMode("docked");
    }
    await expectAt(view);
    // The flight is over: looking away again holds.
    button(await view.canvas(), "Recenter").click();
    await fitted(await view.canvas());
    await settled(await view.canvas());
    expect((await view.canvas()).describe().camera.z).toBeLessThan(1);
    setup();
  },
);

it("[parity:C5] coming back to the village with the agent still selected keeps the camera", async () => {
  usePanelStore.getState().selectAgent(agent.id);
  setup();
  history.replaceState(history.state, "", "#agent=" + agent.id);
  await using view = await mount({ panel: "docked" });
  await fitted(await view.canvas());
  await settled(await view.canvas());
  await vi.waitFor(async () => expect((await view.canvas()).describe().selected).toBe(agent.id));
  expect((await view.canvas()).describe().camera.z).toBeLessThan(1);
});

it("[parity:D13] an unknown agent in the address lets go of the one before it", async () => {
  setup();
  history.replaceState(history.state, "", "#agent=" + agent.id);
  await using view = await mount({ panel: "docked" });
  const canvas = await view.canvas();
  await vi.waitFor(() => expect(canvas.describe().selected).toBe(agent.id), slow);
  location.hash = "#agent=nobody";
  await vi.waitFor(() => expect(canvas.describe().selected).toBeNull(), slow);
  expect(usePanelStore.getState().selectedId).toBeNull();
  expect(location.hash).toBe("");
});
