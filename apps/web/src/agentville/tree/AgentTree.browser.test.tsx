import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import { AgentTree } from "./AgentTree";
import "../../index.css";

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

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
  const start = performance.now();
  await using screen = await render(
    <div style={{ width: 960, height: 600 }}>
      <AgentTree />
    </div>,
    { router: false },
  );
  const root = screen.container;
  const count = () => root.querySelectorAll('[role="treeitem"]').length;
  await vi.waitFor(() => expect(root.textContent).toContain("100 of 1000 shown"), { interval: 10 });
  expect(performance.now() - start).toBeLessThan(400);
  expect(root.querySelector('[data-agent-id="0"]')?.getAttribute("aria-level")).toBe("2");
  expect(root.querySelector('[data-agent-id="1"]')?.getAttribute("aria-level")).toBe("3");
  const expand = performance.now();
  await screen.getByRole("button", { name: "Expand all" }).click();
  await vi.waitFor(() => expect(root.textContent).toContain("1000 of 1000 shown"), {
    interval: 10,
  });
  expect(performance.now() - expand).toBeLessThan(600);
  expect(count()).toBeLessThan(500);
  expect(root.querySelector('[data-agent-id="2"]')?.getAttribute("aria-level")).toBe("4");
  const port = root.querySelector<HTMLElement>('[role="tree"]')!;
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
  // Allow timestamp rounding at 60 Hz. Also retain the legacy worst-stall bound.
  expect(samples.sort((a, b) => a - b)[Math.floor(samples.length * 0.95)]).toBeLessThan(17);
  expect(Math.max(...samples)).toBeLessThan(250);
  port.scrollTop = 0;
  port.parentElement!.parentElement!.style.width = "360px";
  await vi.waitFor(() => expect(port.querySelector("svg")).toBeNull());
  expect(count()).toBeLessThan(120);
  expect(port.scrollWidth).toBe(port.clientWidth);
  await screen.getByRole("button", { name: "Collapse to live" }).click();
  expect(root.textContent).toContain("100 of 1000 shown");
  expect(request).toHaveBeenCalled();
});
