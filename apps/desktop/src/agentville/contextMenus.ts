/**
 * Agentville's right-click items (parity I5), as in the legacy shell: links in the app's pages, and
 * page history and links in the in-app browser. T3's menu adds spelling, images and editing.
 */
import type * as Electron from "electron";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import { routeLink } from "./linkRouting.ts";

interface LinkMenuActions {
  readonly openPanel: (url: string, from: "link" | "tab") => void;
  readonly openExternal: (url: string) => void;
  readonly copyText: (text: string) => void;
}

interface LinkMenuOptions extends LinkMenuActions {
  readonly applicationUrl: string;
}

/** For web links in the app's own pages. Hidden until the caller finds the browser panel there. */
export function openInPanelMenuItem(
  linkUrl: string,
  options: LinkMenuOptions,
): Electron.MenuItemConstructorOptions | undefined {
  if (routeLink(linkUrl, options.applicationUrl) !== "panel") return undefined;
  return {
    label: m(msg("Open Link in Agentville Code")),
    visible: false,
    click: () => options.openPanel(linkUrl, "link"),
  };
}

/** For web, mail and phone links in the app's own pages, not links into an editor. */
export function openExternallyMenuItem(
  linkUrl: string,
  options: LinkMenuOptions,
): Electron.MenuItemConstructorOptions | undefined {
  const route = routeLink(linkUrl, options.applicationUrl);
  if (route !== "panel" && route !== "external") return undefined;
  return {
    label: m(msg("Open Link in Default Browser")),
    click: () => options.openExternal(linkUrl),
  };
}

/** The whole menu for a tab of the village's browser, apart from T3's editing items. */
export function browserTabMenuItems(
  guest: Pick<Electron.WebContents, "getURL" | "isDestroyed" | "navigationHistory" | "reload">,
  linkUrl: string,
  options: LinkMenuOptions,
): Electron.MenuItemConstructorOptions[] {
  const history = guest.navigationHistory;
  const act = (action: () => void) => () => {
    if (!guest.isDestroyed()) action();
  };
  const isWebLink = routeLink(linkUrl, options.applicationUrl) === "panel";
  const pageUrl = linkUrl || guest.getURL();
  return [
    {
      label: m(msg("Back")),
      enabled: history.canGoBack(),
      click: act(() => history.goBack()),
    },
    {
      label: m(msg("Forward")),
      enabled: history.canGoForward(),
      click: act(() => history.goForward()),
    },
    { label: m(msg("Reload")), click: act(() => guest.reload()) },
    ...(linkUrl
      ? [{ label: m(msg("Copy Link Address")), click: () => options.copyText(linkUrl) }]
      : []),
    ...(isWebLink
      ? [
          {
            label: m(msg("Open Link in New Tab")),
            click: () => options.openPanel(linkUrl, "tab"),
          },
        ]
      : []),
    ...(routeLink(pageUrl, options.applicationUrl) === "panel"
      ? [
          {
            label: m(msg("Open in Default Browser")),
            click: () => options.openExternal(pageUrl),
          },
        ]
      : []),
  ];
}
