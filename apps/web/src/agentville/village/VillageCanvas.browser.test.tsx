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
import { fakeTimers, render } from "../../../test/render";
import { usePanelStore } from "../panel/panelStore";
import { VillagePage } from "../shell/VillagePage";
import "../../index.css";

it("renders visible Replay agents on /village, pauses when hidden and opens the owning thread", async () => {
  localStorage.setItem("va.panel", JSON.stringify("docked"));
  usePanelStore.getState().hydrateFromStorage();
  const payload = replaySnapshot();
  const agent = payload.agents[0]!;
  const original = window.fetch.bind(window);
  using request = vi.spyOn(window, "fetch").mockImplementation((url, options) => {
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
  const canvas = screen.container.querySelector("canvas") as HTMLCanvasElement &
    Pick<ReturnType<typeof createVillage>, "describe">;
  await vi.waitFor(
    () => {
      expect(canvas.describe().agents.map((a) => a.id)).toEqual([agent.id]);
      expect(canvas.describe().agents[0]?.rect).toBeTruthy();
    },
    { timeout: 2000 },
  );
  expect(request).toHaveBeenCalled();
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
