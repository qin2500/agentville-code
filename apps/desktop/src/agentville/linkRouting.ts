/**
 * Where a link clicked in the app goes (parity I6), by the legacy shell's rules (`routeLink` and
 * `openPanel` in `desktop/shell.cjs`, `desktop/main.cjs`): the app's own pages stay in the window,
 * web links open in the in-app browser panel, mail and phone links leave the app, and everything
 * else goes nowhere.
 */
import { sameOrigin } from "./permissionGuards.ts";

type LinkRoute = "local" | "panel" | "external" | "deny";

/** A `window.open` feature that sends a web link to the default browser instead of the panel. */
const EXTERNAL_WINDOW_FEATURE = "va-external";

export function routeLink(url: string, applicationUrl: string, features = ""): LinkRoute {
  const target = URL.parse(url);
  if (target === null) return "deny";
  if (target.protocol === "mailto:" || target.protocol === "tel:") return "external";
  if (sameOrigin(url, applicationUrl)) return "local";
  if (target.protocol !== "http:" && target.protocol !== "https:") return "deny";
  return features.split(",").some((feature) => feature.trim() === EXTERNAL_WINDOW_FEATURE)
    ? "external"
    : "panel";
}

type PanelPage = {
  readonly isDestroyed: () => boolean;
  readonly executeJavaScript: (code: string) => Promise<unknown>;
};

const askPage = async (page: PanelPage, code: string): Promise<boolean> => {
  if (page.isDestroyed()) return false;
  try {
    return (await page.executeJavaScript(code)) === true;
  } catch {
    return false; // The page is loading or gone.
  }
};

/** Whether the page on screen has the browser panel. Only the village does. */
export const hasBrowserPanel = (page: PanelPage): Promise<boolean> =>
  askPage(page, "typeof window.vaBrowser?.open === 'function'");

/** Opens `url` as a panel tab. False when the page has no panel or refused the link. */
export const openInBrowserPanel = (
  page: PanelPage,
  url: string,
  from: "link" | "tab",
): Promise<boolean> =>
  askPage(
    page,
    `window.vaBrowser?.open(${JSON.stringify(url)}, { from: ${JSON.stringify(from)} }) === true`,
  );
