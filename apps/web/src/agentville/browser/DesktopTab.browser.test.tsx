import { expect, it } from "vite-plus/test";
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
    tab: { id: "page", url, title: "Example", named: false },
    update: (change: unknown) => void changes.push(change),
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
