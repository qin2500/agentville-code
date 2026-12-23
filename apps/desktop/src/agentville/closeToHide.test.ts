import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";

import {
  type CloseToHideWindow,
  installMacCloseToHide,
  shouldHideOnWindowClose,
} from "./closeToHide.ts";

function createFakeWindow(options: { readonly fullScreen?: boolean } = {}) {
  let listener: ((event?: Electron.Event) => void) | undefined;
  let fullScreen = options.fullScreen ?? false;
  let hidden = false;
  let destroyed = false;

  const window: CloseToHideWindow = {
    isDestroyed: () => destroyed,
    isFullScreen: () => fullScreen,
    setFullScreen: (flag) => {
      fullScreen = flag;
    },
    hide: () => {
      hidden = true;
    },
    on: (_event, cb) => {
      listener = cb;
    },
  };

  return {
    window,
    triggerClose: () => {
      let prevented = false;
      const event = {
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as Electron.Event;
      listener?.(event);
      return { prevented };
    },
    isHidden: () => hidden,
    isFullScreen: () => fullScreen,
    setDestroyed: (value: boolean) => {
      destroyed = value;
    },
  };
}

describe("closeToHide", () => {
  it("[parity:I3] hides instead of closing on macOS while not quitting and exits fullscreen first", () => {
    assert.strictEqual(shouldHideOnWindowClose({ platform: "darwin", quitting: false }), true);
    assert.strictEqual(shouldHideOnWindowClose({ platform: "darwin", quitting: true }), false);
    assert.strictEqual(shouldHideOnWindowClose({ platform: "linux", quitting: false }), false);
    assert.strictEqual(shouldHideOnWindowClose({ platform: "win32", quitting: false }), false);

    const fake = createFakeWindow({ fullScreen: true });
    let quitting = false;
    let flushed = 0;
    installMacCloseToHide(fake.window, {
      platform: "darwin",
      isQuitting: () => quitting,
      onBeforeCloseOrHide: () => {
        flushed += 1;
      },
    });

    const first = fake.triggerClose();
    assert.strictEqual(first.prevented, true);
    assert.strictEqual(fake.isFullScreen(), false);
    assert.strictEqual(fake.isHidden(), true);
    assert.strictEqual(flushed, 1);

    // Once quitting starts, close proceeds normally without preventing default.
    quitting = true;
    const second = fake.triggerClose();
    assert.strictEqual(second.prevented, false);
    assert.strictEqual(flushed, 2);
  });

  it("[parity:I3] allows normal close on non-macOS platforms while still flushing bounds", () => {
    const fake = createFakeWindow();
    let flushed = 0;
    installMacCloseToHide(fake.window, {
      platform: "linux",
      isQuitting: () => false,
      onBeforeCloseOrHide: () => {
        flushed += 1;
      },
    });

    const result = fake.triggerClose();
    assert.strictEqual(result.prevented, false);
    assert.strictEqual(fake.isHidden(), false);
    assert.strictEqual(flushed, 1);
  });
});
