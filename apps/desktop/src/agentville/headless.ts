/**
 * Keeps a test run of the whole desktop app off the screen (`AGENTVILLE_HEADLESS_TEST=1`), as the
 * legacy shell did: no window shown, no focus taken, no Dock icon and no Keychain item. Pages still
 * render. What would leave the app or cover the screen (the default browser, menus, dialogs) is
 * printed instead, for the test to read. Outside that mode this does nothing.
 */
import * as Electron from "electron";

import { isHeadlessTestEnv } from "./AgentvilleDesktopConfig.ts";

const headless = isHeadlessTestEnv(process.env);

const SHOWING_METHODS = [
  "show",
  "showInactive",
  "focus",
  "moveTop",
  "restore",
  "maximize",
  "setFullScreen",
] as const;

const report = (event: string, detail: unknown) => {
  process.stdout.write(`[headless] ${JSON.stringify([event, detail])}\n`);
};

function reportInsteadOfShowing(): void {
  const { dialog, Menu, shell } = Electron;
  shell.openExternal = async (url) => report("open-external", url);
  Menu.prototype.popup = function (this: Electron.Menu) {
    report(
      "menu",
      this.items.filter((item) => item.visible).map((item) => item.label || item.type),
    );
  };
  // Every question gets its Cancel answer.
  dialog.showErrorBox = (title, content) => report("dialog", `${title}: ${content}`);
  dialog.showMessageBox = (async (...args: ReadonlyArray<unknown>) => {
    const options = args.at(-1) as Electron.MessageBoxOptions;
    report("dialog", options.message);
    return { response: options.cancelId ?? 0, checkboxChecked: false };
  }) as typeof dialog.showMessageBox;
  dialog.showOpenDialog = (async () => {
    report("dialog", "open");
    return { canceled: true, filePaths: [] };
  }) as typeof dialog.showOpenDialog;
}

/** Runs before the app is ready, so nothing can appear first. */
export function keepHeadlessRunOffScreen(): void {
  if (!headless) return;
  reportInsteadOfShowing();
  const { app, BrowserWindow } = Electron;
  // Chromium's in-memory stand-in for the macOS Keychain.
  app.commandLine.appendSwitch("use-mock-keychain");
  const nothing = () => {};
  for (const method of SHOWING_METHODS) {
    Object.defineProperty(BrowserWindow.prototype, method, { configurable: true, value: nothing });
  }
  app.focus = nothing;
  // Electron defines the Dock on macOS only.
  if (app.dock === undefined) return;
  app.setActivationPolicy("accessory");
  void app.whenReady().then(() => app.dock?.hide());
}

export const headlessWindowOptions = (
  options: Electron.BrowserWindowConstructorOptions,
): Electron.BrowserWindowConstructorOptions =>
  headless
    ? {
        ...options,
        show: false,
        focusable: false,
        skipTaskbar: true,
        paintWhenInitiallyHidden: true,
      }
    : options;
