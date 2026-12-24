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

/** The panel, open on one tab, with an engine that passes on what agents open. */
async function panelWithAgents(browsers: object[] = []) {
  localStorage.removeItem("agentville.browser.expanded");
  localStorage.removeItem("agentville.browser.width");
  let request = 0;
  const snapshot = { ...replaySnapshot(), browsers, browserOpen: [] as object[] };
  const acknowledged: string[] = [];
  const fetch = vi.spyOn(window, "fetch").mockImplementation(async (input, init) => {
    if (!String(input).includes("browser/open/ack")) return Response.json(snapshot);
    const { id } = JSON.parse(String(init?.body));
    acknowledged.push(id);
    snapshot.browserOpen = snapshot.browserOpen.filter((item) => !("id" in item) || item.id !== id);
    return Response.json({ ok: true });
  });
  const screen = await render(<BrowserPanel covered={false} />);
  await screen.getByRole("button", { name: /^Browser/ }).click();
  return {
    screen,
    acknowledged,
    /** Resolves once the panel has taken them. The engine lists the newest first. */
    async agentOpens(...pages: { agent: string | null; url: string }[]) {
      const items = pages.map(({ agent, url }) => ({
        id: `request-${++request}-${url}`,
        url: location.origin + "/favicon.ico?" + url,
        agentName: agent,
        at: request,
      }));
      snapshot.browserOpen = items.toReversed();
      await vi.waitFor(
        () => expect(acknowledged).toEqual(expect.arrayContaining(items.map(({ id }) => id))),
        { timeout: 6_000 },
      );
    },
    tabs: () =>
      [
        ...document.querySelectorAll('aside button[aria-pressed]:has(+ [aria-label="Close tab"])'),
      ].map((tab) => (tab.getAttribute("aria-pressed") === "true" ? "*" : "") + tab.textContent),
    frame: () =>
      document.querySelector<HTMLIFrameElement>("[data-browser-page]:not([hidden]) iframe")?.src,
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      fetch.mockRestore();
    },
  };
}
const at = (url: string) => location.origin + "/favicon.ico?" + url;

it("[parity:E9] finding M113: an agent's page leaves the address somebody is typing alone", async () => {
  await using panel = await panelWithAgents();
  const { screen } = panel;
  const address = screen.getByRole("textbox", { name: "Address or search" });
  await address.click();
  await userEvent.keyboard("exam");
  const typing = document.activeElement as HTMLInputElement;
  await panel.agentOpens({ agent: "Lead", url: "a" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["*New tab", "Lead"]));
  await userEvent.keyboard("ple");
  expect(document.activeElement).toBe(typing);
  expect(typing.value).toBe("example");

  // Also when it is the agent's own tab that is being typed in: then the page gets one beside it.
  await screen.getByRole("button", { name: "Lead", exact: true }).click();
  await address.click();
  await userEvent.keyboard("x");
  const second = document.activeElement as HTMLInputElement;
  const typed = second.value;
  await panel.agentOpens({ agent: "Lead", url: "b" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["New tab", "*Lead", "Lead"]));
  expect(document.activeElement).toBe(second);
  expect(second.value).toBe(typed);

  // Nobody types: the page is shown.
  second.blur();
  await panel.agentOpens({ agent: "Other", url: "c" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["New tab", "Lead", "Lead", "*Other"]));
  expect(panel.frame()).toBe(at("c"));
});

it("[parity:E9] finding M113: an agent's pages share one tab, with the way back", async () => {
  await using panel = await panelWithAgents();
  const { screen } = panel;
  await panel.agentOpens({ agent: "Lead", url: "a" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["New tab", "*Lead"]));
  await screen.getByRole("button", { name: "New tab", exact: true }).first().click();
  await panel.agentOpens({ agent: "Lead", url: "b" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["New tab", "*Lead"]));
  await vi.waitFor(() => expect(panel.frame()).toBe(at("b")));
  await screen.getByRole("button", { name: "Back" }).click();
  await vi.waitFor(() => expect(panel.frame()).toBe(at("a")));

  // Opened again, the same address is loaded again.
  const frame = document.querySelector("[data-browser-page]:not([hidden]) iframe");
  await panel.agentOpens({ agent: null, url: "x" }, { agent: null, url: "y" });
  await vi.waitFor(() => expect(panel.tabs()).toHaveLength(4));
  await screen.getByRole("button", { name: location.host }).first().click();
  await vi.waitFor(() => expect(panel.frame()).toBe(at("a")));
  await panel.agentOpens({ agent: "Lead", url: "a" });
  await vi.waitFor(() => expect(frame!.isConnected).toBe(false));
  expect(panel.frame()).toBe(at("a"));
  expect(panel.tabs()).toHaveLength(4);

  // The person typed an address into it: it is theirs now, and the agent gets another one.
  await screen.getByRole("textbox", { name: "Address or search" }).fill(at("mine"));
  await userEvent.keyboard("{Enter}");
  (document.activeElement as HTMLElement).blur();
  await vi.waitFor(() => expect(panel.frame()).toBe(at("mine")));
  await panel.agentOpens({ agent: "Lead", url: "c" }, { agent: "Lead", url: "d" });
  await vi.waitFor(() => expect(panel.tabs()).toHaveLength(5));
  expect(panel.tabs().at(-1)).toBe("*Lead");
  // Both came at once: the later one is shown, and the way back leads to the other.
  await vi.waitFor(() => expect(panel.frame()).toBe(at("d")));
  await screen.getByRole("button", { name: "Back" }).click();
  await vi.waitFor(() => expect(panel.frame()).toBe(at("c")));
});

it("[parity:E9] a page somebody works in is theirs: the agent's next one opens behind it", async () => {
  await using panel = await panelWithAgents();
  const { screen } = panel;
  await panel.agentOpens({ agent: "Lead", url: "form" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["New tab", "*Lead"]));
  const form = document.querySelector("[data-browser-page]:not([hidden]) iframe")!;
  // The mouse itself, so the keyboard goes into the page.
  await userEvent.click(form);
  expect(document.activeElement).toBe(form);
  await panel.agentOpens({ agent: "Lead", url: "next" }, { agent: "Other", url: "other" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["New tab", "*Lead", "Lead", "Other"]));
  expect(document.activeElement).toBe(form);
  expect(form.isConnected).toBe(true);
  expect(panel.frame()).toBe(at("form"));

  // Also once the keyboard is elsewhere: what was filled in is still in that page.
  (screen.getByRole("button", { name: "Reload" }).element() as HTMLElement).focus();
  await panel.agentOpens({ agent: "Lead", url: "last" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["New tab", "Lead", "*Lead", "Other"]));
  expect(panel.frame()).toBe(at("last"));
  expect(form.isConnected).toBe(true);
  expect(form.getAttribute("src")).toBe(at("form"));
});

it("[parity:E9] nor does it take an agent's live browser from somebody who controls it", async () => {
  const image = document.createElement("canvas").toDataURL("image/jpeg").split(",")[1];
  const data = JSON.stringify({
    type: "frame",
    data: image,
    meta: { deviceWidth: 300, deviceHeight: 150 },
  });
  class Socket {
    static readonly OPEN = 1;
    readyState = 1;
    set onmessage(tell: (event: object) => void) {
      tell({ data });
    }
    send() {}
    close() {}
  }
  using _socket = stubGlobal("WebSocket", Socket);
  const tabs = [{ targetId: "t1", url: "https://example.com/", title: "Example" }];
  const chrome = { id: "chrome", pid: 1, port: 1, headless: true, agentId: "a", agentName: "Live" };
  await using panel = await panelWithAgents([{ ...chrome, tabs }]);
  const { screen } = panel;
  await screen.getByRole("button", { name: "Take control" }).click();
  const picture = screen.getByRole("img", { name: "Live browser" });
  await expect.element(picture).toHaveFocus();
  await panel.agentOpens({ agent: "Lead", url: "a" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["Lead", "*Live: Example"]));
  await expect.element(picture).toHaveFocus();
  await screen.getByRole("textbox", { name: "Address" }).click();
  await panel.agentOpens({ agent: "Other", url: "b" });
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["Lead", "Other", "*Live: Example"]));

  // Released, it is only looked at.
  await screen.getByRole("button", { name: "Release control" }).click();
  await panel.agentOpens({ agent: "Third", url: "c" });
  await vi.waitFor(() =>
    expect(panel.tabs()).toEqual(["Lead", "Other", "*Third", "Live: Example"]),
  );
});

it("[parity:E6] finding M42: the tab that is shown is in sight in the row of tabs", async () => {
  await using panel = await panelWithAgents();
  const { screen } = panel;
  const inSight = () => {
    const tab = document.querySelector('aside div > button[aria-pressed="true"]')!.parentElement!;
    const row = tab.parentElement!.getBoundingClientRect();
    const { left, right } = tab.getBoundingClientRect();
    expect(left).toBeGreaterThanOrEqual(row.left - 1);
    expect(right).toBeLessThanOrEqual(row.right + 1);
  };
  for (let count = 2; count <= 9; count++) {
    await screen.getByRole("button", { name: "New tab", exact: true }).last().click();
    await vi.waitFor(() => expect(panel.tabs()).toHaveLength(count));
    await vi.waitFor(inSight);
  }
  await panel.agentOpens({ agent: "A lead with a long name", url: "a" });
  await vi.waitFor(() => expect(panel.tabs().at(-1)).toBe("*A lead with a long name"));
  await vi.waitFor(inSight);
  // Out of sight behind the closed panel, it is in sight when that opens again.
  await screen.getByRole("button", { name: "Collapse browser" }).click();
  await screen.getByRole("button", { name: /^Browser \(/ }).click();
  await vi.waitFor(inSight);
});
