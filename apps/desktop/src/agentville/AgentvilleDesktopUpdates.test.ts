import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as AgentvilleDesktopUpdates from "./AgentvilleDesktopUpdates.ts";

const BEHIND = JSON.stringify({
  behindBy: 2,
  canApply: true,
  latest: { sha: "abcdef0123456789", short: "abcdef0" },
});

function harness(options: {
  readonly report: string;
  readonly answer: number;
  readonly applyExit?: number;
  readonly platform?: NodeJS.Platform;
}) {
  const scripts: string[] = [];
  const events: string[] = [];
  const spawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) => {
      if (command._tag !== "StandardCommand") return Effect.die("expected StandardCommand");
      if (command.command === "cmd.exe") scripts.push(command.args.join(" "));
      const script = command.args.slice(command.args.indexOf("node") + 1).join(" ");
      if (command.command !== "cmd.exe") scripts.push(script);
      const check = script.includes("update.ts check");
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          stdin: undefined as never,
          stdout: check ? Stream.succeed(new TextEncoder().encode(options.report)) : Stream.empty,
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => undefined as never,
          getOutputFd: () => Stream.empty,
          exitCode: Effect.succeed(
            ChildProcessSpawner.ExitCode(check ? 0 : (options.applyExit ?? 0)),
          ),
          exitStatus: Effect.succeed({
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(check ? 0 : (options.applyExit ?? 0)),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
        }),
      );
    }),
  );
  const dialog = Layer.succeed(ElectronDialog.ElectronDialog, {
    pickFolder: () => Effect.succeedNone,
    pickFiles: () => Effect.succeed([]),
    showMessageBox: (box) =>
      Effect.sync(() => {
        events.push(`dialog:${box.buttons?.join("|")}`);
        return { response: options.answer, checkboxChecked: false };
      }),
    showMessageBoxSync: () => Effect.succeed(0),
    showErrorBox: () => Effect.void,
  } satisfies ElectronDialog.ElectronDialog["Service"]);
  const app = Layer.succeed(ElectronApp.ElectronApp, {
    metadata: Effect.die("unexpected metadata"),
    systemLocale: Effect.succeed("en-US"),
    preferredSystemLanguages: Effect.succeed(["en-US"]),
    whenReady: Effect.void,
    requestSingleInstanceLock: () => Effect.succeed(true),
    quit: Effect.sync(() => void events.push("quit")),
    exit: () => Effect.void,
    relaunch: () => Effect.sync(() => void events.push("relaunch")),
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
  const environment = DesktopEnvironment.layer({
    dirname: "/repo/apps/desktop/dist-electron",
    homeDirectory: "/fake-home",
    platform: options.platform ?? "darwin",
    processArch: "arm64",
    appVersion: "0.1.0",
    appPath: "/repo",
    isPackaged: false,
    resourcesPath: "/repo/resources",
    runningUnderArm64Translation: false,
  });
  const layer = AgentvilleDesktopUpdates.layer.pipe(
    Layer.provide(Layer.mergeAll(spawner, dialog, app, environment)),
    Layer.provide(
      Layer.succeed(HostProcess.Environment, { AGENTVILLE_CODE_UPDATE_DIR: "/checkout" }),
    ),
    Layer.provide(NodeServices.layer),
  );
  const check = Effect.gen(function* () {
    return yield* (yield* AgentvilleDesktopUpdates.AgentvilleDesktopUpdates).checkNow;
  });
  return { scripts, events, layer, check };
}

describe("AgentvilleDesktopUpdates", () => {
  it.effect("[parity:I10] applies, reinstalls and relaunches on Update now", () => {
    const { scripts, events, layer, check } = harness({ report: BEHIND, answer: 0 });
    return Effect.gen(function* () {
      assert.strictEqual(yield* check, "relaunching");
      assert.deepStrictEqual(scripts, [
        "scripts/agentville/update.ts check --json",
        "scripts/agentville/update.ts apply --json",
        "scripts/agentville/install-desktop.ts --build",
      ]);
      assert.deepStrictEqual(events, ["dialog:Update now|Later", "relaunch", "quit"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("[parity:I10] asks once per version", () => {
    const { scripts, events, layer, check } = harness({ report: BEHIND, answer: 1 });
    return Effect.gen(function* () {
      assert.strictEqual(yield* check, "later");
      assert.strictEqual(yield* check, "later");
      assert.strictEqual(events.length, 1);
      assert.strictEqual(scripts.length, 2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("[parity:I10] does not relaunch when applying fails", () => {
    const { events, layer, check } = harness({ report: BEHIND, answer: 0, applyExit: 1 });
    return Effect.gen(function* () {
      assert.strictEqual(yield* check, "failed");
      assert.notInclude(events, "relaunch");
    }).pipe(Effect.provide(layer));
  });

  it.effect("[parity:I12] hands the update to Update.cmd on Windows and quits", () => {
    const { scripts, events, layer, check } = harness({
      report: BEHIND,
      answer: 0,
      platform: "win32",
    });
    return Effect.gen(function* () {
      assert.strictEqual(yield* check, "relaunching");
      assert.deepStrictEqual(scripts, [
        "scripts/agentville/update.ts check --json",
        "/d /c start Agentville Code update scripts\\agentville\\Update.cmd",
      ]);
      assert.deepStrictEqual(events, ["dialog:Update now|Later", "quit"]);
    }).pipe(Effect.provide(layer));
  });
});
