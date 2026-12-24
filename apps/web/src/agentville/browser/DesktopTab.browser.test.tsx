import { describe, expect, it, vi } from "vite-plus/test";
import { render, stubGlobal } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import { DesktopTab } from "./BrowserPanel";

const config = { partition: "persist:test", webPreferences: "", preloadUrl: "" };

// Chromium has no <webview>: this stands in for Electron's, so only the panel's side is proven here.
it("[parity:E6] the desktop view goes back and forward by its own history and never loads twice", async () => {
  using _fetch = stubGlobal("fetch", async () => Response.json(replaySnapshot()));
  const changes: unknown[] = [];
  const props = (url: string) => ({
    config,
    tab: { id: "page", url, title: "Example", named: false, agent: null },
    update: (change: unknown) => void changes.push(change),
    register: () => {},
  });
  await using screen = await render(<DesktopTab {...props("https://example.com/a")} />);
  const view = document.querySelector("webview")!;
  const calls: string[] = [];
  let at = 0;
  Object.assign(view, {
    canGoBack: () => at > 0,
    canGoForward: () => at < 1,
    goBack: () => (at--, calls.push("back")),
    goForward: () => (at++, calls.push("forward")),
    reload: () => calls.push("reload"),
    loadURL: async (url: string) => void calls.push("load " + url),
  });
  const navigated = (url: string, isMainFrame = true) =>
    view.dispatchEvent(Object.assign(new Event("did-navigate"), { url, isMainFrame }));

  await screen.getByRole("textbox", { name: "Address or search" }).fill("example.com/b");
  await screen.getByRole("button", { name: "Go" }).click();
  expect(calls).toEqual(["load https://example.com/b"]);
  expect(changes.splice(0)).toEqual([{ used: true }]);
  at = 1;
  navigated("https://ads.example.com/frame", false);
  navigated("https://example.com/b");
  expect(changes).toEqual([{ url: "https://example.com/b" }]);
  await screen.rerender(<DesktopTab {...props("https://example.com/b")} />);
  expect(document.querySelector("webview")).toBe(view);
  expect(view.getAttribute("src")).toBe("https://example.com/a");
  await expect
    .element(screen.getByRole("textbox", { name: "Address or search" }))
    .toHaveValue("https://example.com/b");

  await screen.getByRole("button", { name: "Back" }).click();
  navigated("https://example.com/a");
  await screen.getByRole("button", { name: "Forward" }).click();
  await screen.getByRole("button", { name: "Reload" }).click();
  expect(calls.slice(1)).toEqual(["back", "forward", "reload"]);
  view.dispatchEvent(Object.assign(new Event("page-title-updated"), { title: "Page title" }));
  expect(changes.at(-1)).toEqual({ title: "Page title" });
});

/** The desktop view of a page, with the events Electron's sends when a page loads or fails. */
async function desktopView(address = "https://example.com/a") {
  const changes: unknown[] = [];
  const tab = { id: "page", url: address, title: "Example", named: false, agent: null };
  const screen = await render(
    <DesktopTab
      config={config}
      tab={tab}
      update={(change) => void changes.push(change)}
      register={() => {}}
    />,
  );
  const view = document.querySelector("webview")!;
  const calls: string[] = [];
  const can = { back: false };
  Object.assign(view, {
    canGoBack: () => can.back,
    canGoForward: () => false,
    goBack: () => calls.push("back"),
    reload: () => calls.push("reload"),
    loadURL: async (url: string) => void calls.push("load " + url),
  });
  const send = (name: string, detail: object = {}) =>
    void view.dispatchEvent(Object.assign(new Event(name), detail));
  return {
    screen,
    view,
    changes,
    calls,
    can,
    start: () => send("did-start-loading"),
    loaded(url: string) {
      send("did-navigate", { url });
      send("did-stop-loading");
    },
    fail(errorCode: number, errorDescription: string, validatedURL: string, isMainFrame = true) {
      send("did-fail-load", { errorCode, errorDescription, validatedURL, isMainFrame });
      send("did-stop-loading");
    },
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
  };
}

describe("[parity:E6] a page that can't load", () => {
  it.each([
    [
      -105,
      "ERR_NAME_NOT_RESOLVED",
      "The address can't be found. Check that it is spelled correctly.",
    ],
    [-102, "ERR_CONNECTION_REFUSED", "The connection was refused. The server may not be running."],
    [-106, "ERR_INTERNET_DISCONNECTED", "There is no network connection."],
    [-118, "ERR_CONNECTION_TIMED_OUT", "The site took too long to answer."],
    [
      -202,
      "ERR_CERT_AUTHORITY_INVALID",
      "The site's certificate isn't valid, so the connection wouldn't be safe.",
    ],
    [
      -201,
      "ERR_CERT_DATE_INVALID",
      "The site's certificate isn't valid, so the connection wouldn't be safe.",
    ],
    [-107, "ERR_SSL_PROTOCOL_ERROR", "The site didn't offer a secure connection."],
    [-101, "ERR_CONNECTION_RESET", "The connection was cut off before the page arrived."],
    [-310, "ERR_TOO_MANY_REDIRECTS", "Something went wrong while the page was loading."],
  ])("says what happened and where (%i %s)", async (code, name, reason) => {
    await using page = await desktopView();
    const { screen } = page;
    expect(screen.getByRole("alert").query()).toBeNull();
    page.start();
    page.fail(code, name, "https://broken.example/some/page?q=1");
    const alert = screen.getByRole("alert");
    await expect
      .element(alert)
      .toHaveTextContent("This page didn't load" + reason + "https://broken.example/some/page?q=1");
    await expect.element(screen.getByText(name)).toBeVisible();
  });

  it.each([
    ["a load that the next one broke off", -3, "ERR_ABORTED", true],
    ["a frame in the page", -102, "ERR_CONNECTION_REFUSED", false],
  ])("says nothing about %s", async (_what, code, name, isMainFrame) => {
    await using page = await desktopView();
    page.start();
    page.fail(code, name, "https://ads.example/", isMainFrame);
    page.loaded("https://example.com/b");
    await expect.poll(() => page.changes).toEqual([{ url: "https://example.com/b" }]);
    expect(page.screen.getByRole("alert").query()).toBeNull();
  });

  it("tries again once per click, keeps the focus, and goes when the page loads", async () => {
    await using page = await desktopView();
    const { screen } = page;
    page.fail(-102, "ERR_CONNECTION_REFUSED", "http://localhost:3000/");
    const again = screen.getByRole("button", { name: "Try again" });
    await again.click();
    expect(page.calls).toEqual(["reload"]);
    page.start();
    await expect.element(again).toHaveAttribute("aria-disabled", "true");
    await again.click({ force: true });
    expect(page.calls).toEqual(["reload"]);

    const said = screen.getByRole("alert").element();
    page.fail(-118, "ERR_CONNECTION_TIMED_OUT", "http://localhost:3000/");
    await expect.element(screen.getByText("The site took too long to answer.")).toBeVisible();
    // A new alert, so that a screen reader says it again. The buttons stay, and the focus with them.
    expect(screen.getByRole("alert").element()).not.toBe(said);
    expect(document.activeElement).toBe(again.element());
    await again.click();
    expect(page.calls).toEqual(["reload", "reload"]);

    page.start();
    page.loaded("http://localhost:3000/");
    await expect.element(again).not.toBeInTheDocument();
    expect(screen.getByRole("alert").query()).toBeNull();
    // The view that failed is the one that loaded: it was never taken away.
    expect(document.querySelector("webview")).toBe(page.view);
  });

  it("keeps the message while the next address is on its way, also when that one is broken off", async () => {
    await using page = await desktopView();
    page.fail(-105, "ERR_NAME_NOT_RESOLVED", "https://nowhere.example/");
    page.start();
    page.fail(-3, "ERR_ABORTED", "https://example.com/a-download");
    const again = page.screen.getByRole("button", { name: "Try again" });
    await expect.element(again).toHaveAttribute("aria-disabled", "false");
    await expect.element(page.screen.getByText("https://nowhere.example/")).toBeVisible();
  });

  it("belongs to the address that failed: the tab, the way back and the person's own browser", async () => {
    await using page = await desktopView();
    const { screen } = page;
    page.can.back = true;
    page.fail(-105, "ERR_NAME_NOT_RESOLVED", "https://nowhere.example/page");
    await expect.poll(() => page.changes).toEqual([{ url: "https://nowhere.example/page" }]);
    const openExternal = vi.fn(async () => true);
    window.desktopBridge = { openExternal } as unknown as NonNullable<Window["desktopBridge"]>;
    try {
      await screen.getByRole("button", { name: "Open in your own browser" }).click();
      expect(openExternal.mock.calls).toEqual([["https://nowhere.example/page"]]);
    } finally {
      delete window.desktopBridge;
    }
    await screen.getByRole("button", { name: "Back" }).click();
    expect(page.calls).toEqual(["back"]);
    page.loaded("https://example.com/a");
    await expect.element(screen.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("covers the empty view, and stays inside the narrowest panel", async () => {
    await using page = await desktopView();
    const box = page.screen.container;
    box.style.cssText = "display:flex;flex-direction:column;width:300px;height:420px";
    const url = "https://nowhere.example/" + "a-long-path-without-a-break".repeat(6);
    page.fail(-202, "ERR_CERT_AUTHORITY_INVALID", url);
    const alert = page.screen.getByRole("alert");
    await expect.element(alert).toBeVisible();
    const view = page.view.getBoundingClientRect();
    const covering = alert.element().parentElement!.parentElement!;
    expect(covering.getBoundingClientRect()).toEqual(view);
    expect(covering.scrollWidth).toBe(covering.clientWidth);
    // Nothing of the empty page can be reached behind the message.
    expect(page.view.hasAttribute("inert")).toBe(true);
  });
});

it("[parity:E9] what an agent opens in its tab goes through the desktop view's own history", async () => {
  using _fetch = stubGlobal("fetch", async () => Response.json(replaySnapshot()));
  const visits: ((url: string) => void)[] = [];
  const tab = { id: "page", url: "https://a.example/", title: "Lead", named: true, agent: "Lead" };
  await using _screen = await render(
    <DesktopTab
      config={config}
      tab={tab}
      update={() => {}}
      register={(id, visit) => void (id === "page" && visit && visits.push(visit))}
    />,
  );
  const view = document.querySelector("webview")!;
  const loaded: string[] = [];
  Object.assign(view, { loadURL: async (url: string) => void loaded.push(url) });
  visits.at(-1)!("https://a.example/next");
  expect(loaded).toEqual(["https://a.example/next"]);
  expect(document.querySelector("webview")).toBe(view);
  expect(view.getAttribute("src")).toBe("https://a.example/");
});

it("[parity:E9] the desktop view's tab is the person's once the keyboard was in its page", async () => {
  using _fetch = stubGlobal("fetch", async () => Response.json(replaySnapshot()));
  const changes: unknown[] = [];
  const tab = { id: "page", url: "https://a.example/", title: "Lead", named: true, agent: "Lead" };
  await using screen = await render(
    <DesktopTab
      config={config}
      tab={tab}
      update={(change) => void changes.push(change)}
      register={() => {}}
    />,
  );
  await screen.getByRole("textbox", { name: "Address or search" }).click();
  expect(changes).toEqual([]);
  const view = document.querySelector<HTMLElement>("webview")!;
  // What Electron does on a click in the page: the window loses the keyboard to the view.
  view.tabIndex = 0;
  view.focus();
  window.dispatchEvent(new Event("blur"));
  expect(changes).toEqual([{ used: true }]);
});

it("[parity:E9] a second page that comes before the desktop view is ready is the one it loads", async () => {
  using _fetch = stubGlobal("fetch", async () => Response.json(replaySnapshot()));
  const visits: ((url: string) => void)[] = [];
  const tab = { id: "page", url: "https://a.example/", title: "Lead", named: true, agent: "Lead" };
  await using _screen = await render(
    <DesktopTab
      config={config}
      tab={tab}
      update={() => {}}
      register={(id, visit) => void (id === "page" && visit && visits.push(visit))}
    />,
  );
  Object.assign(document.querySelector("webview")!, {
    loadURL: () => {
      throw new Error("The WebView must be attached to the DOM and the dom-ready event emitted");
    },
  });
  visits.at(-1)!("https://a.example/next");
  await vi.waitFor(() =>
    expect(
      [...document.querySelectorAll("webview")].map((view) => view.getAttribute("src")),
    ).toEqual(["https://a.example/next"]),
  );
});
