/**
 * Agentville menu contributions for the desktop application menu (parity I2, I4).
 *
 * - "Restart Engine": asks launchd to restart `local.agentville.server` (attach-only)
 * - "Show Engine Log": reveals the engine's log file in Finder / file manager
 */
import * as Effect from "effect/Effect";
import { msg } from "gt-i18n";
import type * as Electron from "electron";

import * as ElectronDialog from "../electron/ElectronDialog.ts";
import { m } from "../i18n/messages.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as AgentvilleDesktopEngine from "./AgentvilleDesktopEngine.ts";

export interface AgentvilleMenuCallbacks {
  readonly runAction: (
    action: string,
    effect: Effect.Effect<
      void,
      unknown,
      ElectronDialog.ElectronDialog | DesktopWindow.DesktopWindow
    >,
  ) => void;
}

const restartEngineFromMenu = Effect.fn("agentville.desktop.menu.restartEngine")(function* (
  engine: AgentvilleDesktopEngine.AgentvilleDesktopEngine["Service"],
) {
  const result = yield* engine.restartEngine;
  if (result.ok) {
    yield* (yield* DesktopWindow.DesktopWindow)
      .runMainContentsCommand("reload")
      .pipe(Effect.ignore);
    return;
  }
  const logPath = yield* engine.resolveLogPath;
  yield* (yield* ElectronDialog.ElectronDialog)
    .showMessageBox({
      type: "warning",
      title: m(msg("Could Not Restart Engine")),
      message: m(msg("Could not restart the Agentville engine.")),
      detail: `${result.detail}\n\nLog: ${logPath}`,
      buttons: [m(msg("OK"))],
    })
    .pipe(Effect.ignore);
});

const showEngineLogFromMenu = (
  engine: AgentvilleDesktopEngine.AgentvilleDesktopEngine["Service"],
) => engine.showEngineLog.pipe(Effect.asVoid);

export function buildAgentvilleAppMenuItems(
  engine: AgentvilleDesktopEngine.AgentvilleDesktopEngine["Service"],
  callbacks: AgentvilleMenuCallbacks,
): ReadonlyArray<Electron.MenuItemConstructorOptions> {
  return [
    {
      label: m(msg("Restart Engine")),
      click: () => {
        callbacks.runAction("agentville-restart-engine", restartEngineFromMenu(engine));
      },
    },
  ];
}

export function buildAgentvilleFileMenuItems(
  engine: AgentvilleDesktopEngine.AgentvilleDesktopEngine["Service"],
  platform: NodeJS.Platform,
  callbacks: AgentvilleMenuCallbacks,
): ReadonlyArray<Electron.MenuItemConstructorOptions> {
  return [
    {
      label: m(msg("Show Engine Log")),
      click: () => {
        callbacks.runAction("agentville-show-engine-log", showEngineLogFromMenu(engine));
      },
    },
    ...(platform === "darwin" ? [] : buildAgentvilleAppMenuItems(engine, callbacks)),
    { type: "separator" },
  ];
}
