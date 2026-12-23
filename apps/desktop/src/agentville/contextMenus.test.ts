import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";

import {
  browserTabMenuItems,
  openExternallyMenuItem,
  openInPanelMenuItem,
} from "./contextMenus.ts";

function harness() {
  const calls: string[] = [];
  const options = {
    applicationUrl: "agentville-code://app/",
    openPanel: (url: string, from: string) => void calls.push(`panel ${from} ${url}`),
    openExternal: (url: string) => void calls.push(`external ${url}`),
    copyText: (text: string) => void calls.push(`copy ${text}`),
  };
  const guest = {
    getURL: () => "https://example.com/page",
    isDestroyed: () => false,
    reload: () => void calls.push("reload"),
    navigationHistory: {
      canGoBack: () => true,
      canGoForward: () => false,
      goBack: () => void calls.push("back"),
      goForward: () => void calls.push("forward"),
    } as Electron.NavigationHistory,
  };
  return { calls, options, guest };
}

const labels = (items: ReadonlyArray<Electron.MenuItemConstructorOptions>) =>
  items.map((item) => item.label);
const click = (item: Electron.MenuItemConstructorOptions | undefined) =>
  (item?.click as (() => void) | undefined)?.();

describe("Agentville context menus", () => {
  it("[parity:I5] offers a web link in the app to the panel and the default browser", () => {
    const { calls, options } = harness();
    const url = "https://example.com/";
    const panel = openInPanelMenuItem(url, options);
    const external = openExternallyMenuItem(url, options);
    assert.deepStrictEqual(labels([panel!, external!]), [
      "Open Link in Agentville Code",
      "Open Link in Default Browser",
    ]);
    click(panel);
    click(external);
    assert.deepStrictEqual(calls, [`panel link ${url}`, `external ${url}`]);
    assert.isUndefined(openInPanelMenuItem("mailto:hello@example.com", options));
    assert.isUndefined(openInPanelMenuItem("agentville-code://app/village", options));
    assert.isDefined(openExternallyMenuItem("mailto:hello@example.com", options));
    assert.isUndefined(openExternallyMenuItem("vscode://file/etc/hosts", options));
  });

  it("[parity:I5] gives a browser tab its history and page items", () => {
    const { calls, options, guest } = harness();
    const items = browserTabMenuItems(guest, "", options);
    assert.deepStrictEqual(labels(items), ["Back", "Forward", "Reload", "Open in Default Browser"]);
    assert.deepStrictEqual(
      items.slice(0, 2).map((item) => item.enabled),
      [true, false],
    );
    for (const item of items) click(item);
    assert.deepStrictEqual(calls, [
      "back",
      "forward",
      "reload",
      "external https://example.com/page",
    ]);
  });

  it("[parity:I5] gives a link in a browser tab its own items", () => {
    const { calls, options, guest } = harness();
    const url = "https://example.com/next";
    const items = browserTabMenuItems(guest, url, options);
    assert.deepStrictEqual(labels(items).slice(3), [
      "Copy Link Address",
      "Open Link in New Tab",
      "Open in Default Browser",
    ]);
    for (const item of items.slice(3)) click(item);
    assert.deepStrictEqual(calls, [`copy ${url}`, `panel tab ${url}`, `external ${url}`]);

    const unsafe = browserTabMenuItems(guest, "file:///etc/hosts", options);
    assert.deepStrictEqual(labels(unsafe).slice(3), ["Copy Link Address"]);
  });
});
