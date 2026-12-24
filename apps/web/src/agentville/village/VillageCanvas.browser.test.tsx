import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
} from "@tanstack/react-router";
import { replaySnapshot } from "./replay.fixture";
import type { createVillage } from "@matthxie/switchboard-city";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { fakeTimers, render } from "../../../test/render";
import { inTheme, lowestContrast } from "../panel/contrast.fixture";
import { usePanelStore } from "../panel/panelStore";
import { VillagePage } from "../shell/VillagePage";
import "../../index.css";

it("[parity:C14] [parity:C15] renders visible Replay agents on /village, pauses when hidden and opens the owning thread", async () => {
  localStorage.setItem("va.panel", JSON.stringify("docked"));
  usePanelStore.getState().hydrateFromStorage();
  const payload = replaySnapshot();
  const agent = payload.agents[0]!;
  const original = window.fetch.bind(window);
  using request = vi.spyOn(window, "fetch").mockImplementation((url, options) => {
    if (String(url) === "/api/agentville/world-plan") {
      expect(options?.method ?? "GET").toBe("GET");
      return Promise.resolve(
        Response.json({ v: 1, keys: { "va.engine2.seed": { rev: 1, value: 1234567 } } }),
      );
    }
    if (String(url) === "/api/agentville/agents") {
      expect(options?.method ?? "GET").toBe("GET");
      return Promise.resolve(Response.json(payload));
    }
    return original(url, options);
  });
  const root = createRootRoute();
  const villageRoute = createRoute({
    getParentRoute: () => root,
    path: "/village",
    component: VillagePage,
  });
  const threadRoute = createRoute({
    getParentRoute: () => root,
    path: "/$environmentId/$threadId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([villageRoute, threadRoute]),
    history: createMemoryHistory({ initialEntries: ["/village"] }),
  });
  await router.load();
  await using screen = await render(<RouterProvider router={router} />, { router: false });
  const canvas = await vi.waitFor(() => {
    const element = screen.container.querySelector("canvas");
    if (!element) throw new Error("Waiting for the town plan");
    return element as HTMLCanvasElement & Pick<ReturnType<typeof createVillage>, "describe">;
  });
  await vi.waitFor(
    () => {
      expect(canvas.describe().agents.map((a) => a.id)).toEqual([agent.id]);
      expect(canvas.describe().agents[0]?.rect).toBeTruthy();
    },
    { timeout: 2000 },
  );
  expect(request).toHaveBeenCalled();
  expect(localStorage.getItem("va.engine2.seed")).toBe("1234567");
  usePanelStore.getState().selectAgent(agent.id);
  const tag = await vi.waitFor(() => {
    const element = canvas.parentElement!.querySelector("[data-village-labels] .tag.sel");
    if (!element) throw new Error("Waiting for the selected villager's tag");
    return element;
  });
  for (const theme of ["light", "dark"] as const) {
    using _theme = inTheme(theme);
    expect((await lowestContrast(tag)).ratio, theme).toBeGreaterThan(4.5);
  }
  usePanelStore.getState().selectAgent(null);
  const labels = canvas.parentElement!.querySelector("button[aria-pressed]")!;
  const previous = labels.getAttribute("aria-pressed");
  const look = () => {
    const { color, backgroundColor } = getComputedStyle(labels);
    return color + backgroundColor;
  };
  const first = look();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
  await vi.waitFor(() => expect(labels.getAttribute("aria-pressed")).not.toBe(previous));
  expect(look()).not.toBe(first);
  // The full panel hides the village; B still switches its labels.
  usePanelStore.getState().setPanelMode("full");
  await vi.waitFor(() => expect(canvas.getClientRects()).toHaveLength(0));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
  await vi.waitFor(() => expect(labels.getAttribute("aria-pressed")).toBe(previous));
  usePanelStore.getState().setPanelMode("docked");
  await vi.waitFor(() => expect(canvas.getClientRects()).not.toHaveLength(0));
  const zen = labels.nextElementSibling as HTMLButtonElement;
  zen.click();
  await vi.waitFor(() => expect(zen.getAttribute("aria-pressed")).toBe("true"));
  // [parity:D13] Real keys, with the panel mounted: under Village only its keys are quiet and Esc
  // brings everything back; a dialog keeps the village's keys too.
  await userEvent.keyboard("f");
  expect(usePanelStore.getState().panelMode).toBe("docked");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(zen.getAttribute("aria-pressed")).toBe("false"));
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("role", "dialog");
  dialog.dataset.open = "";
  await userEvent.keyboard("b");
  expect(labels.getAttribute("aria-pressed")).toBe(previous);
  dialog.remove();
  expect(canvas.describe().loop.fps).toBeLessThanOrEqual(8);
  using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  const before = canvas.describe().loop;
  expect(before.active).toBe(false);
  {
    using _timers = fakeTimers();
    await vi.advanceTimersByTimeAsync(350);
  }
  expect(canvas.describe().loop.frames - before.frames).toBe(0);
  expect(canvas.describe().loop.moverFrames - before.moverFrames).toBe(0);
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  const rect = canvas.describe().agents[0]!.rect!;
  const bounds = canvas.getBoundingClientRect();
  canvas.dispatchEvent(
    new MouseEvent("dblclick", {
      bubbles: true,
      clientX: bounds.left + rect.x + rect.w / 2,
      clientY: bounds.top + rect.y + rect.h / 2,
    }),
  );
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/local/replay-1"));
});
