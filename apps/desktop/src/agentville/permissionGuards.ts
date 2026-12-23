/**
 * The legacy Agentville shell's permission and navigation rules (`desktop/main.cjs`, `shell.cjs`):
 * deny by default, for both the app window and the village's in-app browser.
 */
import type * as Electron from "electron";

export const AGENTVILLE_BROWSER_PROFILE_ID = "agentville";

const APP_PERMISSIONS: ReadonlySet<string> = new Set([
  "notifications",
  "clipboard-sanitized-write",
  "fullscreen",
]);
const BROWSER_PERMISSIONS: ReadonlySet<string> = new Set([
  "fullscreen",
  "clipboard-sanitized-write",
]);

type PermissionSession = Pick<
  Electron.Session,
  "setPermissionRequestHandler" | "setPermissionCheckHandler"
>;

const browserPartitions = new Set<string>();
const browserSessions = new WeakSet<object>();

// Custom schemes serialize their origin as "null", so compare scheme and host.
export function sameOrigin(left: string, right: string): boolean {
  const a = URL.parse(left);
  const b = URL.parse(right);
  return (
    a !== null && b !== null && a.host !== "" && a.protocol === b.protocol && a.host === b.host
  );
}

/**
 * The app window's session: a short allowlist, and only for the app's own pages. The one addition
 * to the legacy list is the microphone, without camera or screen, for T3's voice input.
 */
export function installAppPermissionHandlers(
  session: PermissionSession,
  applicationUrl: string,
): void {
  const allowed = (permission: string, url: string, microphoneOnly: boolean) =>
    (APP_PERMISSIONS.has(permission) || (permission === "media" && microphoneOnly)) &&
    sameOrigin(url, applicationUrl);
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const types = "mediaTypes" in details ? details.mediaTypes : undefined;
    const microphoneOnly = types?.length === 1 && types[0] === "audio";
    callback(allowed(permission, details.requestingUrl || contents.getURL(), microphoneOnly));
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) =>
    allowed(permission, requestingOrigin, details.mediaType === "audio"),
  );
}

/** The village browser's own partition. Replaces the wider handlers T3's preview installs. */
export function installBrowserPermissionHandlers(
  session: PermissionSession,
  partition: string,
): void {
  browserPartitions.add(partition);
  browserSessions.add(session);
  session.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(BROWSER_PERMISSIONS.has(permission)),
  );
  session.setPermissionCheckHandler((_contents, permission) => BROWSER_PERMISSIONS.has(permission));
}

export const isAgentvilleBrowserPartition = (partition: string): boolean =>
  browserPartitions.has(partition);

export const isAgentvilleBrowserSession = (session: object): boolean =>
  browserSessions.has(session);

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * A village browser tab may show any web page except Agentville itself: a tab on the app's or the
 * engine's origin could call the owner-only API as if it were the page.
 */
export function isAllowedBrowserUrl(url: string, ownOrigins: ReadonlyArray<string>): boolean {
  const target = URL.parse(url);
  if (target === null || (target.protocol !== "http:" && target.protocol !== "https:")) {
    return false;
  }
  return !ownOrigins.some((origin) => {
    const own = URL.parse(origin);
    return (
      own !== null &&
      (sameOrigin(url, origin) ||
        (own.port === target.port &&
          LOOPBACK_HOSTS.has(own.hostname) &&
          LOOPBACK_HOSTS.has(target.hostname)))
    );
  });
}

/**
 * What a page in any `<webview>` may never have, whatever the element asked for: Node, another
 * webview, or a page without the web's own security rules.
 */
export function lockDownGuestPreferences(preferences: Electron.WebPreferences): void {
  Object.assign(preferences, {
    webviewTag: false,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
  } satisfies Electron.WebPreferences);
}

/** Holds a village browser tab to web pages; a page that opens a window gets a new tab instead. */
export function guardBrowserGuest(
  contents: Pick<Electron.WebContents, "on" | "setWindowOpenHandler">,
  ownOrigins: ReadonlyArray<string>,
  openTab: (url: string) => void,
): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedBrowserUrl(url, ownOrigins)) openTab(url);
    return { action: "deny" };
  });
  const guard = (event: { readonly preventDefault: () => void }, url: string) => {
    if (!isAllowedBrowserUrl(url, ownOrigins)) event.preventDefault();
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
}
