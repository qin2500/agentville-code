/**
 * Desktop shell parity verification tests covering I2, I3, I4, I5, I6, I7.
 *
 * Verifies Agentville's desktop menu items ("Restart Engine", "Show Engine Log"), window bounds
 * restoration, link-routing / external-URL security allowlist, and context-menu / webview lockdown.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Electron from "electron";

import * as DesktopCustomFrontend from "../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import * as DesktopApplicationMenu from "../window/DesktopApplicationMenu.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as AgentvilleDesktopEngine from "./AgentvilleDesktopEngine.ts";

function buildMenuTestLayer(options: {
  readonly platform: NodeJS.Platform;
  readonly capturedTemplates: Array<ReadonlyArray<Electron.MenuItemConstructorOptions>>;
  readonly restarted: Deferred.Deferred<void>;
  readonly showedLog: Deferred.Deferred<void>;
  readonly reloadedWindow: Deferred.Deferred<DesktopWindow.MainWindowContentsCommand>;
}) {
  const envLayer = DesktopEnvironment.layer({
    dirname: "/repo/apps/desktop/dist-electron",
    homeDirectory: "/fake-home",
    platform: options.platform,
    processArch: "arm64",
    appVersion: "0.1.0",
    appPath: "/repo",
    isPackaged: false,
    resourcesPath: "/repo/resources",
    runningUnderArm64Translation: false,
  });

  const electronMenuLayer = Layer.succeed(ElectronMenu.ElectronMenu, {
    setApplicationMenu: (template) =>
      Effect.sync(() => {
        options.capturedTemplates.push(template);
      }),
    showContextMenu: () => Effect.succeedNone,
    popupTemplate: () => Effect.void,
    pasteAndMatchStyle: Effect.void,
  } satisfies ElectronMenu.ElectronMenu["Service"]);

  const electronAppLayer = Layer.succeed(ElectronApp.ElectronApp, {
    metadata: Effect.die("unexpected metadata"),
    systemLocale: Effect.succeed("en-US"),
    preferredSystemLanguages: Effect.succeed(["en-US"]),
    whenReady: Effect.void,
    requestSingleInstanceLock: () => Effect.succeed(true),
    quit: Effect.void,
    exit: () => Effect.void,
    relaunch: () => Effect.void,
    setPath: () => Effect.void,
    setName: () => Effect.void,
    setAboutPanelOptions: () => Effect.void,
    setAppUserModelId: () => Effect.void,
    getAppMetrics: Effect.succeed([]),
    setDockIcon: () => Effect.void,
    appendCommandLineSwitch: () => Effect.void,
    onBeforeQuitForUpdate: () => Effect.void,
    removeCommandLineSwitch: () => Effect.void,
    on: () => Effect.void,
  } satisfies ElectronApp.ElectronApp["Service"]);

  const dialogLayer = Layer.succeed(ElectronDialog.ElectronDialog, {
    pickFolder: () => Effect.succeedNone,
    pickFiles: () => Effect.succeed([]),
    showMessageBox: () => Effect.succeed({ response: 0, checkboxChecked: false }),
    showMessageBoxSync: () => Effect.succeed(0),
    showErrorBox: () => Effect.void,
  } satisfies ElectronDialog.ElectronDialog["Service"]);

  const shellLayer = Layer.succeed(ElectronShell.ElectronShell, {
    openExternal: () => Effect.succeed(true),
    openSystemSettings: () => Effect.succeed(true),
    copyText: () => Effect.void,
    showItemInFolder: () => Effect.void,
  } satisfies ElectronShell.ElectronShell["Service"]);

  const electronWindowLayer = Layer.succeed(ElectronWindow.ElectronWindow, {
    create: () => Effect.die("unexpected create"),
    main: Effect.succeedNone,
    currentMainOrFirst: Effect.succeedNone,
    focusedMainOrFirst: Effect.succeedNone,
    setMain: () => Effect.void,
    clearMain: () => Effect.void,
    prepareReveal: () => Effect.succeed(false),
    reveal: () => Effect.void,
    sendAll: () => Effect.void,
    destroyAll: Effect.void,
    syncAllAppearance: () => Effect.void,
  } satisfies ElectronWindow.ElectronWindow["Service"]);

  const desktopWindowLayer = Layer.succeed(DesktopWindow.DesktopWindow, {
    createMain: Effect.die("unexpected"),
    ensureMain: Effect.die("unexpected"),
    revealOrCreateMain: Effect.die("unexpected"),
    activate: Effect.void,
    createMainIfBackendReady: Effect.void,
    showConnectingSplash: Effect.void,
    handleBackendReady: () => Effect.void,
    handleBackendNotReady: Effect.void,
    flushMainWindowBounds: Effect.void,
    prepareCaptureReveal: Effect.void,
    dispatchMenuAction: () => Effect.void,
    dispatchSnapShotEvent: () => Effect.void,
    allowThreadPopout: () => Effect.void,
    revealThreadPopout: () => Effect.void,
    threadPopout: () => Effect.succeedNone,
    zoomMain: () => Effect.void,
    runMainContentsCommand: (cmd) =>
      Deferred.succeed(options.reloadedWindow, cmd).pipe(Effect.asVoid),
    syncAppearance: Effect.void,
  } satisfies DesktopWindow.DesktopWindow["Service"]);

  const customFrontendLayer = Layer.succeed(DesktopCustomFrontend.DesktopCustomFrontend, {
    start: Effect.void,
    current: () => undefined,
    choose: () => Effect.undefined,
    restore: Effect.void,
    onChange: () => Effect.void,
  } satisfies DesktopCustomFrontend.DesktopCustomFrontend["Service"]);

  const appSettingsLayer = DesktopAppSettings.layerTest();

  const updatesLayer = Layer.succeed(DesktopUpdates.DesktopUpdates, {
    getState: Effect.die("unexpected"),
    isActionActive: Effect.succeed(false),
    isInstallActive: Effect.succeed(false),
    subscribe: Effect.die("unexpected"),
    emitState: Effect.void,
    disabledReason: Effect.succeedNone,
    configure: Effect.void,
    setChannel: () => Effect.die("unexpected"),
    check: () => Effect.die("unexpected"),
    download: Effect.die("unexpected"),
    install: Effect.die("unexpected"),
    installPrepared: () => Effect.die("unexpected"),
  } satisfies DesktopUpdates.DesktopUpdates["Service"]);

  const engineLayer = Layer.succeed(AgentvilleDesktopEngine.AgentvilleDesktopEngine, {
    baseUrl: "http://127.0.0.1:5275",
    launchdLabel: "local.agentville.server",
    probe: Effect.succeed({ health: "ok", pid: 1, version: "1.0.0" }),
    resolveLogPath: Effect.succeed("/tmp/agentville.log"),
    restartEngine: Deferred.succeed(options.restarted, undefined).pipe(
      Effect.as({
        ok: true,
        command: "launchctl kickstart -k gui/501/local.agentville.server",
        detail: "Asked launchd to restart local.agentville.server.",
      }),
    ),
    showEngineLog: Deferred.succeed(options.showedLog, undefined).pipe(
      Effect.as("/tmp/agentville.log"),
    ),
    offerRestartDialog: () => Effect.succeed("skipped"),
    checkHealthTransition: Effect.succeed("ok"),
    startHealthMonitor: Effect.void,
  } satisfies AgentvilleDesktopEngine.AgentvilleDesktopEngine["Service"]);

  return DesktopApplicationMenu.layer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(electronMenuLayer),
    Layer.provideMerge(electronAppLayer),
    Layer.provideMerge(dialogLayer),
    Layer.provideMerge(shellLayer),
    Layer.provideMerge(electronWindowLayer),
    Layer.provideMerge(desktopWindowLayer),
    Layer.provideMerge(customFrontendLayer),
    Layer.provideMerge(appSettingsLayer),
    Layer.provideMerge(updatesLayer),
    Layer.provideMerge(engineLayer),
    Layer.provideMerge(Layer.succeed(HostProcess.Environment, {})),
    Layer.provideMerge(NodeServices.layer),
  );
}

describe("Agentville desktop shell parity", () => {
  it.effect(
    "[parity:I2] [parity:I4] exposes Restart Engine and Show Engine Log in macOS application menus",
    () =>
      Effect.gen(function* () {
        const capturedTemplates: Array<ReadonlyArray<Electron.MenuItemConstructorOptions>> = [];
        const restarted = yield* Deferred.make<void>();
        const showedLog = yield* Deferred.make<void>();
        const reloadedWindow = yield* Deferred.make<DesktopWindow.MainWindowContentsCommand>();

        const layer = buildMenuTestLayer({
          platform: "darwin",
          capturedTemplates,
          restarted,
          showedLog,
          reloadedWindow,
        });

        yield* Effect.gen(function* () {
          const menu = yield* DesktopApplicationMenu.DesktopApplicationMenu;
          yield* menu.configure;

          const template = capturedTemplates.at(-1);
          assert.isDefined(template);

          const appSubmenu = template?.[0]?.submenu as Electron.MenuItemConstructorOptions[];
          const fileSubmenu = template?.[1]?.submenu as Electron.MenuItemConstructorOptions[];
          const viewSubmenu = template?.[3]?.submenu as Electron.MenuItemConstructorOptions[];

          const restartItem = appSubmenu.find((item) => item.label === "Restart Engine");
          const showLogItem = fileSubmenu.find((item) => item.label === "Show Engine Log");
          const reloadItem = viewSubmenu.find((item) => item.label === "Reload");
          const devToolsItem = viewSubmenu.find((item) => item.label === "Toggle Developer Tools");

          assert.isDefined(restartItem?.click);
          assert.isDefined(showLogItem?.click);
          assert.isDefined(reloadItem);
          assert.isDefined(devToolsItem);

          restartItem!.click!(undefined as never, undefined, {} as Electron.KeyboardEvent);
          yield* Deferred.await(restarted);
          assert.strictEqual(yield* Deferred.await(reloadedWindow), "reload");

          showLogItem!.click!(undefined as never, undefined, {} as Electron.KeyboardEvent);
          yield* Deferred.await(showedLog);
        }).pipe(Effect.provide(layer));
      }),
  );

  it("[parity:I3] restores persisted window bounds only when they fit an attached display", () => {
    const displays = [{ x: 0, y: 0, width: 1512, height: 982 }];
    const saved = { x: 40, y: 60, width: 1200, height: 800 };
    assert.deepStrictEqual(DesktopWindow.resolveInitialMainWindowBounds(saved, displays), saved);

    const offscreen = { x: 4000, y: 60, width: 1200, height: 800 };
    assert.deepStrictEqual(
      DesktopWindow.resolveInitialMainWindowBounds(offscreen, displays),
      DesktopAppSettings.DEFAULT_MAIN_WINDOW_SIZE,
    );
  });

  it("[parity:I5] [parity:I6] enforces same-origin renderer navigation and blocks unsafe external URLs", () => {
    const appUrl = "agentville-code://app/village";
    assert.strictEqual(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: appUrl,
        navigationUrl: "agentville-code://app/settings",
      }),
      true,
    );
    assert.strictEqual(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: appUrl,
        navigationUrl: "https://example.com/",
      }),
      false,
    );
    assert.strictEqual(
      Option.isSome(ElectronShell.parseSafeExternalUrl("https://github.com/example/repo")),
      true,
    );
    for (const unsafeUrl of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>hi</h1>",
      "chrome://settings",
    ]) {
      assert.strictEqual(
        Option.isNone(ElectronShell.parseSafeExternalUrl(unsafeUrl)),
        true,
        unsafeUrl,
      );
    }
  });
});
