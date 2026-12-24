import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import { AgentTree } from "./AgentTree";
import "../../index.css";

// Frame and wall-clock budgets fail with runner load, so they run only when asked:
// VITE_AGENTVILLE_BENCH=1 vp test run --project browser src/agentville/tree
const bench = import.meta.env.VITE_AGENTVILLE_BENCH === "1";
// oxlint-disable-next-line t3code/no-frame-waits-in-browser-tests -- frame intervals are the measurement
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
// oxlint-disable-next-line t3code/no-wall-clock-in-tests -- benchmark, asserted behind the env gate
const clock = () => performance.now();

it("virtualizes 1,000 reports in the chart and outline within the scroll frame budget", async () => {
  const payload = replaySnapshot();
  const seed = payload.agents[0]!;
  const agents = Array.from({ length: 1000 }, (_, i) => {
    const index = i % 20;
    return {
      ...seed,
      id: String(i),
      name: `Agent ${i}`,
      role: index === 0 ? "boss" : index === 1 ? "lead" : "sub",
      parentId: index === 0 ? null : String(i - index + (index === 1 ? 0 : 1)),
      bucket: index > 1 ? "resting" : "building",
    };
  });
  const original = window.fetch.bind(window);
  using request = vi
    .spyOn(window, "fetch")
    .mockImplementation((url, init) =>
      String(url) === "/api/agentville/agents"
        ? Promise.resolve(Response.json({ ...payload, agents }))
        : original(url, init),
    );
  const start = clock();
  await using screen = await render(
    <div style={{ width: 960, height: 600 }}>
      <AgentTree />
    </div>,
    { router: false },
  );
  const root = screen.container;
  const count = () => root.querySelectorAll('[role="treeitem"]').length;
  await vi.waitFor(() => expect(root.textContent).toContain("100 of 1000 shown"), { interval: 10 });
  const openMs = clock() - start;
  expect(root.querySelector('[data-agent-id="0"]')?.getAttribute("aria-level")).toBe("2");
  expect(root.querySelector('[data-agent-id="1"]')?.getAttribute("aria-level")).toBe("3");
  const expand = clock();
  await screen.getByRole("button", { name: "Expand all" }).click();
  await vi.waitFor(() => expect(root.textContent).toContain("1000 of 1000 shown"), {
    interval: 10,
  });
  const expandMs = clock() - expand;
  expect(count()).toBeLessThan(500);
  expect(root.querySelector('[data-agent-id="2"]')?.getAttribute("aria-level")).toBe("4");
  const port = root.querySelector<HTMLElement>('[role="tree"]')!;
  root.querySelector<HTMLElement>('[data-agent-id="1"]')!.click();
  const focused = () =>
    document.getElementById(port.getAttribute("aria-activedescendant")!)?.dataset.agentId;
  await vi.waitFor(() => expect(focused()).toBe("1"));
  port.scrollTop = port.scrollHeight;
  await frame();
  await frame();
  expect(focused()).toBe("1");
  port.scrollTop = 0;
  await frame();
  const samples: number[] = [];
  let previous = await frame();
  for (let i = 1; i <= 72; i++) {
    port.scrollTop = i * 64;
    const now = await frame();
    samples.push(now - previous);
    previous = now;
  }
  expect(root.querySelector('[data-agent-id="0"]')).toBeNull();
  expect(count()).toBeGreaterThan(0);
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.floor(samples.length * 0.95)]!;
  const max = samples.at(-1)!;
  if (bench) {
    console.log("tree bench", { openMs, expandMs, p95, max, dom: count() });
    expect(openMs).toBeLessThan(400);
    expect(expandMs).toBeLessThan(600);
    // One 60 Hz frame plus timestamp rounding, and the legacy worst-stall bound.
    expect(p95).toBeLessThan(17);
    expect(max).toBeLessThan(250);
  }
  port.scrollTop = 0;
  port.parentElement!.parentElement!.style.width = "360px";
  await vi.waitFor(() => expect(port.querySelector("path[stroke]")).toBeNull());
  expect(count()).toBeLessThan(120);
  expect(port.scrollWidth).toBe(port.clientWidth);
  await screen.getByRole("button", { name: "Collapse to live" }).click();
  expect(root.textContent).toContain("100 of 1000 shown");
  expect(request).toHaveBeenCalled();
});
