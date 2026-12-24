import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import { openTerminalLink } from "../terminal/handle";
import { BrowserPanel } from "./BrowserPanel";
import { useBrowser } from "./browserStore";

/** As after a reload: the tabs last as long as the page, and so from one test to the next. */
const fresh = () => useBrowser.setState(useBrowser.getInitialState(), true);

it("[parity:E6] [parity:E8] [parity:E9] opens queued, terminal and page URLs in the same collapsible panel", async () => {
  fresh();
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
  fresh();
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
  fresh();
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
  fresh();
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
  fresh();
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
  fresh();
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
async function panelWithAgents(browsers: object[] = [], width?: number) {
  localStorage.removeItem("agentville.browser.expanded");
  if (width) localStorage.setItem("agentville.browser.width", String(width));
  else localStorage.removeItem("agentville.browser.width");
  fresh();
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

/** Another page of the app takes the place of the village, and the panel's with it. */
const elsewhere = ({ screen }: Awaited<ReturnType<typeof panelWithAgents>>) =>
  screen.rerender(<p>Settings</p>);
const backInVillage = ({ screen }: Awaited<ReturnType<typeof panelWithAgents>>) =>
  screen.rerender(<BrowserPanel covered={false} />);

it("[parity:E6] finding M112: another page of the app leaves the tabs as they were", async () => {
  await using panel = await panelWithAgents();
  const { screen } = panel;
  await screen.getByRole("textbox", { name: "Address or search" }).fill(at("mine"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(panel.frame()).toBe(at("mine")));
  (document.activeElement as HTMLElement).blur();
  for (const url of ["a", "b"]) {
    await panel.agentOpens({ agent: "Lead", url });
    await vi.waitFor(() => expect(panel.frame()).toBe(at(url)));
  }
  await elsewhere(panel);
  expect(document.querySelector("aside")).toBeNull();
  await backInVillage(panel);
  expect(panel.tabs()).toEqual([location.host, "*Lead"]);
  expect(panel.frame()).toBe(at("b"));

  // The way back is still there, and the agent's next page still finds its tab.
  await screen.getByRole("button", { name: "Back" }).click();
  await vi.waitFor(() => expect(panel.frame()).toBe(at("a")));
  await panel.agentOpens({ agent: "Lead", url: "c" });
  await vi.waitFor(() => expect(panel.frame()).toBe(at("c")));
  expect(panel.tabs()).toEqual([location.host, "*Lead"]);

  // A new tab is one of its own.
  await screen.getByRole("button", { name: "New tab", exact: true }).click();
  await vi.waitFor(() => expect(panel.tabs()).toEqual([location.host, "Lead", "*New tab"]));
  await screen.getByRole("button", { name: location.host }).first().click();
  await vi.waitFor(() => expect(panel.frame()).toBe(at("mine")));

  // Put away, it stays away.
  await screen.getByRole("button", { name: "Collapse browser" }).click();
  await elsewhere(panel);
  await backInVillage(panel);
  const toggle = screen.getByRole("button", { name: "Browser (3)" });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  expect(panel.frame()).toBe(at("mine"));
});

it("[parity:E6] finding M112: of an agent's live tabs, the closed ones stay closed and the ended ones go", async () => {
  const sockets: { readyState: number }[] = [];
  class Socket {
    static readonly OPEN = 1;
    readyState = 1;
    constructor() {
      sockets.push(this);
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  using _socket = stubGlobal("WebSocket", Socket);
  const streaming = () => sockets.filter(({ readyState }) => readyState === 1).length;
  const tab = (name: string) => ({ targetId: name, url: "https://example.com/", title: name });
  const chrome = { id: "chrome", pid: 1, port: 1, headless: true, agentId: "a", agentName: "Live" };
  const live = { ...chrome, tabs: [tab("closed"), tab("ended"), tab("stays")] };
  await using panel = await panelWithAgents([live]);
  const { screen } = panel;
  await vi.waitFor(() => expect(panel.tabs()).toHaveLength(3), { timeout: 6_000 });
  await screen.getByRole("button", { name: "Close tab" }).first().click();
  await screen.getByRole("button", { name: "Live: ended" }).click();
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["*Live: ended", "Live: stays"]));
  await vi.waitFor(() => expect(streaming()).toBe(1));

  await elsewhere(panel);
  expect(streaming()).toBe(0);
  live.tabs = [tab("closed"), tab("stays"), tab("new")];
  await backInVillage(panel);
  await vi.waitFor(() => expect(panel.tabs()).toEqual(["*Live: stays", "Live: new"]));
  await vi.waitFor(() => expect(streaming()).toBe(1));

  // The last ones closed as well: nothing brings them back.
  for (let left = 2; left; left--)
    await screen.getByRole("button", { name: "Close tab" }).first().click();
  await elsewhere(panel);
  await backInVillage(panel);
  const toggle = screen.getByRole("button", { name: "Browser", exact: true });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  expect(streaming()).toBe(0);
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

/** The row of tabs, with four tabs of an agent's browser whose titles come with a later answer. */
async function rowOfTabs(width: number) {
  await page.viewport(1440, 900);
  const browser = {
    id: "b",
    pid: 1,
    port: 1,
    headless: true,
    agentId: "lead",
    agentName: "Lead",
    tabs: [0, 1, 2, 3].map((n) => ({ targetId: `t${n}`, title: `Tab ${n}`, url: at(`${n}`) })),
  };
  const panel = await panelWithAgents([browser], width);
  const tab = (n: number) =>
    document.querySelectorAll('aside [aria-label="Close tab"]')[n]!.parentElement!;
  await vi.waitFor(() => expect(panel.tabs()).toHaveLength(4), { timeout: 6_000 });
  const row = () => tab(0).closest<HTMLElement>(".overflow-x-auto")!;
  return {
    panel,
    row,
    choose: (n: number) => tab(n).querySelector("button")!.click(),
    async title(n: number, title: string) {
      browser.tabs = browser.tabs.map((t, i) => (i === n ? { ...t, title } : t));
      await vi.waitFor(() => expect(tab(n).textContent).toContain(title), { timeout: 6_000 });
    },
    /** How far each end of a tab, close button included, lies outside the row. */
    outside(n: number) {
      const [whole, part] = [row(), tab(n)].map((element) => element.getBoundingClientRect());
      const over = [whole!.left - part!.left, part!.right - whole!.right];
      return over.map((px) => Math.max(0, Math.round(px)));
    },
    [Symbol.asyncDispose]: () => panel[Symbol.asyncDispose](),
  };
}
const LONG = "A page whose title is long and arrives late";

it("[parity:E6] finding M42: the active tab stays in the row, close button included, as titles arrive", async () => {
  await using tabs = await rowOfTabs(300);
  expect(document.querySelector("aside")!.offsetWidth).toBe(300);
  tabs.choose(3);
  await vi.waitFor(() => expect(tabs.outside(3)).toEqual([0, 0]));
  await tabs.title(3, LONG);
  await vi.waitFor(() => expect(tabs.outside(3)).toEqual([0, 0]));
  // One before it pushes it along.
  await tabs.title(1, LONG);
  await vi.waitFor(() => expect(tabs.outside(3)).toEqual([0, 0]));
});

it("[parity:E6] finding M42: the active tab stays in the row as the panel gets narrower", async () => {
  await using tabs = await rowOfTabs(640);
  tabs.choose(3);
  await vi.waitFor(() => expect(tabs.outside(3)).toEqual([0, 0]));
  tabs.panel.screen.getByRole("separator", { name: "Resize browser" }).element().focus();
  await userEvent.keyboard("{Home}");
  await vi.waitFor(() => expect(document.querySelector("aside")!.offsetWidth).toBe(300));
  await vi.waitFor(() => expect(tabs.outside(3)).toEqual([0, 0]));
});

it("[parity:E6] finding M42: a title moves nobody who scrolled the row, and no tab that isn't active", async () => {
  await using tabs = await rowOfTabs(300);
  tabs.choose(3);
  const row = tabs.row();
  await vi.waitFor(() => expect(row.scrollLeft).toBeGreaterThan(0));
  const scrolled = new Promise((resolve) =>
    row.addEventListener("scroll", resolve, { once: true }),
  );
  row.scrollLeft = 0;
  await scrolled;
  await tabs.title(3, LONG);
  await tabs.title(3, "Short");
  expect(row.scrollLeft).toBe(0);

  tabs.choose(0);
  await tabs.title(3, LONG);
  await tabs.title(3, "Short");
  expect(row.scrollLeft).toBe(0);
});

it("[parity:E6] finding M42: the active tab is in the row again after a terminal covered the panel", async () => {
  await using tabs = await rowOfTabs(300);
  tabs.choose(3);
  await tabs.panel.screen.rerender(<BrowserPanel covered />);
  await vi.waitFor(() => expect(document.querySelector("aside")).toBeNull());
  await tabs.panel.screen.rerender(<BrowserPanel covered={false} />);
  await vi.waitFor(() => expect(tabs.outside(3)).toEqual([0, 0]));
  await tabs.title(3, LONG);
  await vi.waitFor(() => expect(tabs.outside(3)).toEqual([0, 0]));
});
