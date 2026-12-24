import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../../test/render";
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
  const frame = () =>
    screen.container.querySelector<HTMLIFrameElement>("[data-browser-page]:not([hidden]) iframe");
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
  await vi.waitFor(() => expect(frame()!.checkVisibility()).toBe(false));
  expect(acknowledgements).toHaveLength(1);
});

it("[parity:E6] keeps its width and expanded state, and says why an address cannot open", async () => {
  await page.viewport(1440, 900);
  localStorage.removeItem("agentville.browser.width");
  localStorage.removeItem("agentville.browser.expanded");
  using _fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(async () => Response.json(replaySnapshot()));
  const panel = () => document.querySelector<HTMLElement>("aside[data-browser-expanded]");
  const first = await render(<BrowserPanel covered={false} />);
  await first.getByRole("button", { name: "Browser" }).click();
  const address = first.getByRole("textbox", { name: "Address or search" });
  for (const refused of ["javascript:alert(1)", "file:///nope", "data:text/html,x", "http://"]) {
    await address.fill(refused);
    await first.getByRole("button", { name: "Go" }).click();
    await expect
      .element(first.getByRole("alert"))
      .toHaveTextContent("Enter a web address or search term.");
    expect(document.querySelector("[data-browser-page] iframe"), refused).toBeNull();
    await address.fill(location.origin + "/favicon.ico");
    await first.getByRole("button", { name: "Go" }).click();
    await vi.waitFor(() => expect(first.container.querySelector("[role=alert]")).toBeNull());
    await first.getByRole("button", { name: "Close browser" }).click();
    await first.getByRole("button", { name: "Browser" }).click();
  }
  first.getByRole("separator", { name: "Resize browser" }).element().focus();
  await userEvent.keyboard("{ArrowLeft}");
  await first.getByRole("button", { name: "Expand browser" }).click();
  expect(panel()!.dataset.browserExpanded).toBe("true");
  await first.unmount();
  await using again = await render(<BrowserPanel covered={false} />);
  await again.getByRole("button", { name: "Browser" }).click();
  expect(panel()!.dataset.browserExpanded).toBe("true");
  await again.getByRole("button", { name: "Expand browser" }).click();
  await expect
    .element(again.getByRole("separator", { name: "Resize browser" }))
    .toHaveAttribute("aria-valuenow", "536");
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

it("[parity:E6] a tab keeps its history and its page through a switch and a collapse; closing frees it", async () => {
  localStorage.removeItem("agentville.browser.expanded");
  const url = location.origin + "/favicon.ico";
  using _fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(async () => Response.json(replaySnapshot()));
  await using screen = await render(<BrowserPanel covered={false} />);
  const frames = () => [...document.querySelectorAll<HTMLIFrameElement>("aside iframe")];
  const go = async (to: string) => {
    await screen.getByRole("textbox", { name: "Address or search" }).fill(to);
    await screen.getByRole("button", { name: "Go" }).click();
  };
  await screen.getByRole("button", { name: "Browser" }).click();
  await go(url + "?a");
  await vi.waitFor(() => expect(frames()).toHaveLength(1));
  const page = frames()[0]!;
  await go(url + "?b");
  await vi.waitFor(() => expect(page.src).toBe(url + "?b"));
  // A frame loads again when it leaves the document, even to be put back, or when its src is set.
  let disturbed = 0;
  const watch = new MutationObserver((records) => {
    for (const record of records)
      if (record.target === page || [...record.removedNodes].some((node) => node.contains(page)))
        disturbed++;
  });
  watch.observe(document.body, { subtree: true, childList: true, attributeFilter: ["src"] });

  await screen.getByRole("button", { name: "New tab", exact: true }).first().click();
  await vi.waitFor(() => expect(page.checkVisibility()).toBe(false));
  await go(url + "?other");
  await vi.waitFor(() => expect(frames()).toHaveLength(2));
  await screen.getByRole("button", { name: location.host }).first().click();
  await vi.waitFor(() => expect(page.checkVisibility()).toBe(true));

  await screen.getByRole("button", { name: "Collapse browser" }).click();
  await vi.waitFor(() => expect(page.checkVisibility()).toBe(false));
  const toggle = screen.getByRole("button", { name: "Browser (2)" });
  await expect.element(toggle).toHaveFocus();
  await toggle.click();
  expect(frames()[0]).toBe(page);
  expect(page.checkVisibility()).toBe(true);
  expect(disturbed).toBe(0);
  watch.disconnect();

  await screen.getByRole("button", { name: "Back" }).click();
  await vi.waitFor(() => expect(page.src).toBe(url + "?a"));
  await expect.element(screen.getByRole("button", { name: "Forward" })).toBeEnabled();

  await screen.getByRole("button", { name: "Close tab" }).first().click();
  await vi.waitFor(() => expect(page.isConnected).toBe(false));
  expect(frames()).toHaveLength(1);
});

it("[parity:E6] an agent's live tab streams only while it is on screen", async () => {
  class Socket {
    static readonly OPEN = 1;
    static readonly all: Socket[] = [];
    readyState = 1;
    constructor() {
      Socket.all.push(this);
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  using _socket = stubGlobal("WebSocket", Socket);
  const streaming = () => Socket.all.filter((socket) => socket.readyState === 1).length;
  const snapshot = {
    ...replaySnapshot(),
    browsers: [
      {
        id: "chrome",
        pid: 1,
        port: 1,
        headless: true,
        agentId: "claude-code:a",
        agentName: "Replay",
        tabs: [{ targetId: "t1", url: "https://example.com/", title: "Example" }],
      },
    ],
  };
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async () => Response.json(snapshot));
  await using screen = await render(<BrowserPanel covered={false} />);
  await screen.getByRole("button", { name: "Browser (1)" }).click();
  await vi.waitFor(() => expect(streaming()).toBe(1));
  await screen.getByRole("button", { name: "New tab", exact: true }).click();
  await vi.waitFor(() => expect(streaming()).toBe(0));
  await screen.getByRole("button", { name: "Replay: Example" }).click();
  await vi.waitFor(() => expect(streaming()).toBe(1));
  await screen.getByRole("button", { name: "Collapse browser" }).click();
  await vi.waitFor(() => expect(streaming()).toBe(0));
  await screen.getByRole("button", { name: "Browser (2)" }).click();
  await vi.waitFor(() => expect(streaming()).toBe(1));
  await screen.rerender(<BrowserPanel covered />);
  await vi.waitFor(() => expect(streaming()).toBe(0));
});

it("[parity:E6] the panel starts below the top bar, also when the bar wraps to more rows", async () => {
  using _fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(async () => Response.json(replaySnapshot()));
  await using screen = await render(
    <header style={{ position: "fixed", top: 0, left: 0, height: 90 }}>
      <BrowserPanel covered={false} />
    </header>,
  );
  await screen.getByRole("button", { name: "Browser" }).click();
  const panel = document.querySelector("aside")!;
  await vi.waitFor(() => expect(panel.getBoundingClientRect().top).toBe(90));
  document.querySelector("header")!.style.height = "50px";
  await vi.waitFor(() => expect(panel.getBoundingClientRect().top).toBe(50));
  await screen.getByRole("button", { name: "Expand browser" }).click();
  expect(panel.getBoundingClientRect().top).toBe(50);
  expect(panel.getBoundingClientRect().left).toBe(0);
  localStorage.removeItem("agentville.browser.expanded");
});
