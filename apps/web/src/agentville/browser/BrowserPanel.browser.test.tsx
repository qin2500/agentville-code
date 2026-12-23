import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import { openTerminalLink } from "../terminal/handle";
import { BrowserPanel } from "./BrowserPanel";

it("[parity:E6] [parity:E8] [parity:E9] opens queued, terminal and page URLs in the same collapsible panel", async () => {
  const url = location.origin + "/favicon.ico";
  const snapshot = {
    ...replaySnapshot(),
    browserOpen: [{ id: "request", url, agentName: "Replay", at: 1 }],
  };
  const acknowledgements: unknown[] = [];
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname;
    if (path === "/api/agentville/agents") return Response.json(snapshot);
    if (path === "/api/agentville/browser/open/ack") {
      acknowledgements.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    }
    throw new Error("Unexpected request");
  });
  await using screen = await render(
    <>
      <BrowserPanel covered={false} />
      <a href={url + "#page"}>Fixture</a>
    </>,
  );
  const frame = () => screen.container.querySelector("iframe");
  await vi.waitFor(() => expect(frame()?.src).toBe(url));
  expect(acknowledgements).toEqual([{ id: "request" }]);
  expect(window.vaBrowser?.open("file:///invalid")).toBe(false);
  expect(window.vaBrowser?.open(url + "#terminal", { from: "terminal" })).toBe(true);
  await vi.waitFor(() => expect(frame()?.src).toBe(url + "#terminal"));
  screen.container.querySelector("a")!.click();
  await vi.waitFor(() => expect(frame()?.src).toBe(url + "#page"));
  screen.container
    .querySelector<HTMLButtonElement>('button[aria-label="Collapse browser"]')!
    .click();
  await vi.waitFor(() => expect(frame()).toBeNull());
  expect(acknowledgements).toHaveLength(1);
});

it("[parity:E6] keeps its width and expanded state, and says why an address cannot open", async () => {
  localStorage.removeItem("agentville.browser.width");
  localStorage.removeItem("agentville.browser.expanded");
  using _fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(async () => Response.json(replaySnapshot()));
  const panel = () => document.querySelector<HTMLElement>("aside[data-browser-expanded]");
  const first = await render(<BrowserPanel covered={false} />);
  await first.getByRole("button", { name: "Browser" }).click();
  await first.getByRole("textbox", { name: "Address or search" }).fill("file:///nope");
  await first.getByRole("button", { name: "Go" }).click();
  await expect.element(first.getByRole("alert")).toHaveTextContent("Enter a web address");
  await first.getByRole("slider", { name: "Resize browser" }).fill("640");
  await first.getByRole("button", { name: "Expand browser" }).click();
  expect(panel()!.dataset.browserExpanded).toBe("true");
  await first.unmount();
  await using again = await render(<BrowserPanel covered={false} />);
  await again.getByRole("button", { name: "Browser" }).click();
  expect(panel()!.dataset.browserExpanded).toBe("true");
  await again.getByRole("button", { name: "Expand browser" }).click();
  await expect
    .element(again.getByRole("slider", { name: "Resize browser" }))
    .toHaveValue(640 as never);
});

it("[parity:E9] a terminal link enters the panel in the desktop app only", async () => {
  using external = vi.spyOn(window, "open").mockImplementation(() => null);
  const entered: unknown[] = [];
  window.vaBrowser = { open: (url) => (entered.push(url), true) };
  openTerminalLink("https://example.com/desktop", true);
  expect(entered).toEqual(["https://example.com/desktop"]);
  expect(external).not.toHaveBeenCalled();
  openTerminalLink("https://example.com/web", false);
  expect(entered).toHaveLength(1);
  await vi.waitFor(() => expect(external).toHaveBeenCalled());
  delete window.vaBrowser;
});
