/** The village and the list say why the engine doesn't run. */
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { resetPanelState } from "../panel/fixtures";
import { VillageCanvas } from "../village/VillageCanvas";
import { replaySnapshot } from "../village/replay.fixture";
import "../../index.css";

const TITLE = "Another program has port 5275, which the Agentville engine needs.";
const STEP = "Quit python3 (process 42). The engine then starts by itself.";

it("names the program on the port in both, after the engine had time to start, until it answers", async () => {
  using _timers = fakeTimers({ now: Date.UTC(2030, 0, 1) });
  resetPanelState("docked");
  let down = true;
  using _request = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === "_status")
      return Response.json(
        down
          ? {
              engine: null,
              health: "refused",
              portHolder: { port: 5275, name: "python3", pid: 42 },
            }
          : { engine: null, health: "ok" },
      );
    if (down) return Response.json({ error: "Not running" }, { status: 503 });
    if (path === "agents") return Response.json(replaySnapshot());
    return Response.json({}, { status: 404 });
  });
  await using screen = await render(
    <div className="flex h-screen w-screen">
      <AgentvillePanel />
      <div className="relative flex-1">
        <VillageCanvas />
      </div>
    </div>,
  );
  // Second by second, because the answers come in real time.
  const later = (seconds: number) =>
    act(async () => {
      for (let second = 0; second < seconds; second++) await vi.advanceTimersByTimeAsync(1000);
    });
  const list = () => screen.container.querySelector("#list")?.textContent;
  const village = () =>
    [...screen.container.querySelectorAll('p[role="status"]')].map((line) => line.textContent);

  await later(20);
  expect(screen.container.textContent).not.toContain("Another program");
  await later(25);
  expect(list()).toContain(TITLE + STEP);
  expect(village()).toContain(`${TITLE} ${STEP}`);

  down = false;
  await later(6);
  expect(screen.container.textContent).not.toContain("Another program");
  expect(list()).toContain(replaySnapshot().agents[0]!.name);
});
