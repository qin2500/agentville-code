/** The same page after a reload, which the app does once it has restarted the engine. */
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { engine, later, open } from "../../../test/agentville/engineNotices";

// Before the page's modules load, as after a reload: down for 40 s.
vi.hoisted(() => {
  const now = Date.UTC(2030, 0, 1);
  vi.setSystemTime(now);
  sessionStorage.setItem(
    "agentville.engine.outage",
    JSON.stringify({ since: now - 40_000, failed: 4, answered: true, leftAt: now - 1_000 }),
  );
});

const portHolder = { port: 5275, name: "python3", pid: 42 };

it("goes on where it was before the reload, and waits again only after the engine answered", async () => {
  expect(sessionStorage.getItem("agentville.engine.outage")).toBeNull();
  using state = engine();
  state.down = true;
  state.status = { engine: null, health: "down", portHolder };
  await using _screen = await open();
  await later(3);
  const reason = page.getByText("The program on port 5275 doesn't answer: python3 (process 42).");
  await expect.element(reason).toBeVisible();

  state.down = false;
  state.status = { engine: null, health: "ok" };
  await later(8);
  await expect.element(reason).not.toBeInTheDocument();
  state.down = true;
  state.status = { engine: null, health: "down", portHolder };
  await later(25);
  expect(reason.elements()).toEqual([]);
  await later(15);
  await expect.element(reason).toBeVisible();
});
