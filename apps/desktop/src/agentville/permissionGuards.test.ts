import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";

import {
  guardBrowserGuest,
  installAppPermissionHandlers,
  installBrowserPermissionHandlers,
  isAllowedBrowserUrl,
  lockDownGuestPreferences,
} from "./permissionGuards.ts";

const APP_URL = "agentville-code://app/";

function fakeSession() {
  let request: Parameters<Electron.Session["setPermissionRequestHandler"]>[0] = null;
  let check: Parameters<Electron.Session["setPermissionCheckHandler"]>[0] = null;
  const session = {
    setPermissionRequestHandler: (handler: typeof request) => {
      request = handler;
    },
    setPermissionCheckHandler: (handler: typeof check) => {
      check = handler;
    },
  };
  const asks = (permission: string, requestingUrl: string) => {
    let granted: boolean | undefined;
    request?.(
      { getURL: () => requestingUrl } as Electron.WebContents,
      permission as "notifications",
      (value) => {
        granted = value;
      },
      { requestingUrl, isMainFrame: true },
    );
    const checked = check?.(null, permission as "notifications", requestingUrl, {
      isMainFrame: true,
    });
    return [granted, checked];
  };
  return { session, asks };
}

describe("Agentville permission guards", () => {
  it("[parity:I6] allows the app's own notifications, clipboard writes and fullscreen", () => {
    const { session, asks } = fakeSession();
    installAppPermissionHandlers(session, APP_URL);
    for (const permission of ["notifications", "clipboard-sanitized-write", "fullscreen"]) {
      assert.deepStrictEqual(asks(permission, `${APP_URL}village`), [true, true], permission);
    }
  });

  it("[parity:I6] denies other permissions and other origins", () => {
    const { session, asks } = fakeSession();
    installAppPermissionHandlers(session, APP_URL);
    for (const permission of ["media", "geolocation", "clipboard-read", "openExternal"]) {
      assert.deepStrictEqual(asks(permission, APP_URL), [false, false], permission);
    }
    assert.deepStrictEqual(asks("notifications", "https://example.com/"), [false, false]);

    const browser = fakeSession();
    installBrowserPermissionHandlers(browser.session, "persist:test");
    assert.deepStrictEqual(browser.asks("fullscreen", "https://example.com/"), [true, true]);
    assert.deepStrictEqual(browser.asks("notifications", "https://example.com/"), [false, false]);
  });

  it("[parity:I6] allows only the microphone, and only from the app's own pages", () => {
    const { session } = fakeSession();
    let request: Parameters<Electron.Session["setPermissionRequestHandler"]>[0] = null;
    let check: Parameters<Electron.Session["setPermissionCheckHandler"]>[0] = null;
    installAppPermissionHandlers(
      {
        ...session,
        setPermissionRequestHandler: (handler) => {
          request = handler;
        },
        setPermissionCheckHandler: (handler) => {
          check = handler;
        },
      },
      APP_URL,
    );
    const requested = (url: string, mediaTypes: Array<"audio" | "video">) => {
      let granted: boolean | undefined;
      request?.(
        { getURL: () => url } as Electron.WebContents,
        "media",
        (value) => {
          granted = value;
        },
        { requestingUrl: url, isMainFrame: true, mediaTypes },
      );
      return granted;
    };
    const checked = (url: string, mediaType: "audio" | "video" | "unknown") =>
      check?.(null, "media", url, { isMainFrame: true, mediaType });

    assert.strictEqual(requested(APP_URL, ["audio"]), true);
    assert.strictEqual(checked(APP_URL, "audio"), true);
    for (const types of [["video"], ["audio", "video"], []] as const) {
      assert.strictEqual(requested(APP_URL, [...types]), false, types.join());
    }
    assert.strictEqual(checked(APP_URL, "video"), false);
    assert.strictEqual(checked(APP_URL, "unknown"), false);
    assert.strictEqual(requested("https://example.com/", ["audio"]), false);
    assert.strictEqual(checked("https://example.com/", "audio"), false);
  });

  it("[parity:I6] denies a browser tab navigating to the engine, the app or a non-web URL", () => {
    const own = [APP_URL, "http://127.0.0.1:5275"];
    assert.strictEqual(isAllowedBrowserUrl("https://example.com/", own), true);
    const listeners = new Map<string, (event: object, url: string) => void>();
    guardBrowserGuest(
      {
        on: ((name: string, listener: (event: object, url: string) => void) => {
          listeners.set(name, listener);
        }) as never,
        setWindowOpenHandler: () => {},
      },
      own,
      () => {},
    );
    for (const url of ["http://localhost:5275/api", `${APP_URL}x`, "file:///etc/hosts"]) {
      for (const name of ["will-navigate", "will-redirect"]) {
        let denied = false;
        listeners.get(name)?.({ preventDefault: () => (denied = true) }, url);
        assert.strictEqual(denied, true, `${name} ${url}`);
      }
    }
  });

  it("[parity:I6] turns a browser tab's new window into a panel tab, never a window", () => {
    let open: Parameters<Electron.WebContents["setWindowOpenHandler"]>[0] | undefined;
    const tabs: string[] = [];
    guardBrowserGuest(
      {
        on: (() => {}) as never,
        setWindowOpenHandler: (handler) => {
          open = handler;
        },
      },
      [APP_URL, "http://127.0.0.1:5275"],
      (url) => tabs.push(url),
    );
    for (const url of [
      "https://example.com/next",
      "http://127.0.0.1:5275/",
      "file:///etc/hosts",
      "javascript:alert(1)",
    ]) {
      assert.deepStrictEqual(open?.({ url } as Electron.HandlerDetails), { action: "deny" }, url);
    }
    assert.deepStrictEqual(tabs, ["https://example.com/next"]);
  });

  it("[parity:I6] locks a webview down whatever its element asked for", () => {
    const preferences: Electron.WebPreferences = {
      nodeIntegration: true,
      nodeIntegrationInSubFrames: true,
      nodeIntegrationInWorker: true,
      contextIsolation: false,
      sandbox: false,
      webSecurity: false,
      allowRunningInsecureContent: true,
      webviewTag: true,
    };
    lockDownGuestPreferences(preferences);
    assert.deepStrictEqual(preferences, {
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    });
  });
});
