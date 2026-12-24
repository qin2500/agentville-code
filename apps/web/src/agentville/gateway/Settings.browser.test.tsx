import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../../test/render";
import { mockEngine } from "./mockEngine.fixture";
import { GatewaySettings } from "./Settings";

/** The settings of a gateway whose answers a test can change. */
async function settings() {
  await page.viewport(900, 900);
  const status = { live: false, unread: 2, autoMinutes: 5, autoSendSeconds: 15 };
  const engine = mockEngine({}, 200, {
    "gateway/status": status,
    "gateway/routes": { routes: [] },
    "gateway/outbox": { items: [] },
  });
  const { mock } = vi.mocked(window.fetch);
  const screen = await render(<GatewaySettings />);
  const asked = () => mock.calls.filter(([url]) => String(url).endsWith("gateway/status")).length;
  await expect.element(screen.getByText(/not running/)).toBeVisible();
  return {
    screen,
    status,
    asked,
    /** Lets the time of the next question pass, and its answer arrive. */
    async later() {
      const before = asked();
      await vi.advanceTimersByTimeAsync(5_000);
      await vi.waitFor(() => expect(asked()).toBeGreaterThan(before));
    },
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      engine[Symbol.dispose]();
    },
  };
}
const minutes = page.getByRole("spinbutton", { name: /minutes/ });
const seconds = page.getByRole("spinbutton", { name: /seconds/ });

it("[parity:H1] finding F14: says by itself when the gateway comes back or goes", async () => {
  await using gateway = await settings();
  const { screen, status } = gateway;
  const terminal = screen.getByRole("button", { name: "Open terminal" });
  await expect.element(terminal).toBeVisible();
  status.live = true;
  status.unread = 3;
  await gateway.later();
  await expect
    .element(screen.getByText("Example gateway · running · 3 unread · receives only"))
    .toBeVisible();
  await expect.element(terminal).not.toBeInTheDocument();

  status.live = false;
  await gateway.later();
  await expect.element(terminal).toBeVisible();
});

it("[parity:H1] a number somebody types stays, and what else is new is shown", async () => {
  await using gateway = await settings();
  const { screen, status } = gateway;
  await minutes.fill("7");
  // Another window saves both numbers.
  Object.assign(status, { live: true, autoMinutes: 9, autoSendSeconds: 30 });
  await gateway.later();
  await expect.element(seconds).toHaveValue(30);
  await expect.element(screen.getByText(/· running ·/)).toBeVisible();
  await expect.element(minutes).toHaveValue(7);
  await expect.element(minutes).toHaveFocus();

  // Not saved yet, but still wanted.
  await userEvent.keyboard("{Tab}");
  await gateway.later();
  await expect.element(minutes).toHaveValue(7);
  await minutes.fill("5");
  await userEvent.keyboard("{Tab}");
  await gateway.later();
  await expect.element(minutes).toHaveValue(9);
});

it("[parity:H1] an answer from before a number was saved doesn't bring the old one back", async () => {
  await using gateway = await settings();
  const { status, asked } = gateway;
  const engine = window.fetch;
  let answer: (() => void) | undefined;
  using _slow = stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("route/settings")) {
      Object.assign(status, JSON.parse(String(init?.body)));
      return Response.json({ autoMinutes: status.autoMinutes, autoSendSeconds: 15 });
    }
    const response = await engine(url, init);
    if (String(url).endsWith("gateway/status") && !answer)
      await new Promise<void>((resolve) => (answer = resolve));
    return response;
  });
  const before = asked();
  await vi.advanceTimersByTimeAsync(5_000);
  await vi.waitFor(() => expect(asked()).toBe(before + 1));
  await minutes.fill("7");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(asked()).toBe(before + 2));
  (document.activeElement as HTMLElement).blur();
  answer!();
  await vi.advanceTimersByTimeAsync(100);
  await expect.element(minutes).toHaveValue(7);
});

it("[parity:H1] asks only while the settings can be seen", async () => {
  await using gateway = await settings();
  const { asked } = gateway;
  const quiet = async () => {
    const before = asked();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(asked()).toBe(before);
  };
  {
    using _hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await quiet();
  }
  await gateway.later();
  const above = document.createElement("div");
  above.style.height = "3000px";
  document.body.prepend(above);
  try {
    await quiet();
  } finally {
    above.remove();
  }
  await gateway.later();
});
