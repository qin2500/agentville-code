/**
 * macOS close-to-hide behavior for the main desktop window (parity I3).
 *
 * Closing the main window on macOS hides it instead of destroying it so notifications, chimes, and
 * background polls continue uninterrupted. Clicking the Dock icon (`activate`) brings it back.
 * Quitting (Cmd+Q / Quit menu / before-quit) still closes the window normally.
 */
import type * as Electron from "electron";

export interface CloseToHideWindow {
  readonly isDestroyed: () => boolean;
  readonly isFullScreen: () => boolean;
  readonly setFullScreen: (flag: boolean) => void;
  readonly hide?: () => void;
  readonly on: (event: "close", listener: (event?: Electron.Event) => void) => unknown;
}

export interface CloseToHideOptions {
  readonly platform: NodeJS.Platform;
  readonly isQuitting: () => boolean;
  readonly onBeforeCloseOrHide: () => void;
}

export function shouldHideOnWindowClose(input: {
  readonly platform: NodeJS.Platform;
  readonly quitting: boolean;
}): boolean {
  return input.platform === "darwin" && !input.quitting;
}

/**
 * Registers the `close` listener on `window`. Always runs `onBeforeCloseOrHide()` (e.g. flushing
 * persisted window bounds). On macOS while not quitting, prevents close, exits fullscreen if
 * active, and hides the window.
 */
export function installMacCloseToHide(
  window: CloseToHideWindow,
  options: CloseToHideOptions,
): void {
  window.on("close", (event) => {
    options.onBeforeCloseOrHide();
    if (
      !shouldHideOnWindowClose({
        platform: options.platform,
        quitting: options.isQuitting(),
      })
    ) {
      return;
    }
    event?.preventDefault();
    if (window.isDestroyed()) return;
    if (window.isFullScreen()) {
      window.setFullScreen(false);
    }
    window.hide?.();
  });
}
