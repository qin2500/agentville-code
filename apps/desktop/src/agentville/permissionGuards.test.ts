import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";

import {
  guardBrowserGuest,
  installAppPermissionHandlers,
  installBrowserPermissionHandlers,
  isAllowedBrowserUrl,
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
    );
    for (const url of ["http://localhost:5275/api", `${APP_URL}x`, "file:///etc/hosts"]) {
      for (const name of ["will-navigate", "will-redirect"]) {
        let denied = false;
        listeners.get(name)?.({ preventDefault: () => (denied = true) }, url);
        assert.strictEqual(denied, true, `${name} ${url}`);
      }
    }
  });
});
