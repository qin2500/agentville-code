import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import { makeHarness } from "../updates/updatesTestHarness.ts";
import * as DesktopCliShim from "./DesktopCliShim.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { resolveDesktopBaseDir, resolveDesktopStateDir } from "./DesktopStatePaths.ts";
import * as DesktopUserData from "./DesktopUserData.ts";

describe("Desktop isolation defaults", () => {
  it("resolves default desktop base and state directories under ~/.agentville-code, never ~/.t3", () => {
    const homeDirectory = "/home/developer";
    const baseDir = resolveDesktopBaseDir({
      homeDirectory,
      joinPath: (...parts) => parts.join("/"),
      t3Home: Option.none(),
    });
    assert.equal(baseDir, "/home/developer/.agentville-code");
    assert.notInclude(baseDir, "/.t3");

    const devStateDir = resolveDesktopStateDir({
      baseDir,
      isDevelopment: true,
      joinPath: (...parts) => parts.join("/"),
      t3Home: Option.none(),
    });
    const prodStateDir = resolveDesktopStateDir({
      baseDir,
      isDevelopment: false,
      joinPath: (...parts) => parts.join("/"),
      t3Home: Option.none(),
    });
    assert.equal(devStateDir, "/home/developer/.agentville-code/dev");
    assert.equal(prodStateDir, "/home/developer/.agentville-code/userdata");
  });

  it.effect("uses isolated Electron userData, app IDs, schemes, and CLI shim names", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const appData = "/home/developer/.config";
      const prodUserData = yield* DesktopUserData.resolveUserDataPath({
        appDataDirectory: appData,
        isDevelopment: false,
        platform: "darwin",
      });
      const devUserData = yield* DesktopUserData.resolveUserDataPath({
        appDataDirectory: appData,
        isDevelopment: true,
        platform: "darwin",
      });
      assert.equal(prodUserData, path.join(appData, "agentville-code"));
      assert.equal(devUserData, path.join(appData, "agentville-code-dev"));

      assert.equal(ElectronProtocol.getDesktopScheme(false), "agentville-code");
      assert.equal(ElectronProtocol.getDesktopScheme(true), "agentville-code-dev");
      assert.equal(ElectronProtocol.getDesktopOrigin(false), "agentville-code://app");
      assert.equal(ElectronProtocol.getDesktopOrigin(true), "agentville-code-dev://app");

      const prodEnv = yield* Effect.service(DesktopEnvironment.DesktopEnvironment).pipe(
        Effect.provide(
          DesktopEnvironment.layer({
            dirname: "/repo/apps/desktop/src",
            homeDirectory: "/home/developer",
            platform: "darwin",
            processArch: "arm64",
            appVersion: "1.0.0",
            appPath: "/repo",
            isPackaged: true,
            resourcesPath: "/repo/resources",
            runningUnderArm64Translation: false,
          }).pipe(Layer.provide(DesktopConfig.layerTest({}))),
        ),
      );
      assert.equal(prodEnv.branding.baseName, "Agentville Code");
      assert.equal(prodEnv.appUserModelId, "dev.agentville.code");
      assert.equal(prodEnv.baseDir, "/home/developer/.agentville-code");
      assert.equal(prodEnv.stateDir, "/home/developer/.agentville-code/userdata");
      assert.equal(
        DesktopCliShim.launcherPath(prodEnv),
        "/home/developer/.agentville-code/bin/avcode",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("disables automatic updates by default without mock updates or policy feed", () => {
    const harness = makeHarness({
      env: { T3CODE_DESKTOP_MOCK_UPDATES: "false" },
    });
    const withUpstreamFeedFile = Layer.mergeAll(
      harness.layer,
      FileSystem.layerNoop({
        readFileString: () => Effect.succeed("provider: github\nowner: pingdotgg\nrepo: t3code\n"),
      }),
    );

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        const state = yield* updates.getState;
        assert.equal(state.status, "disabled");
        assert.isFalse(state.enabled);
        assert.equal(harness.checkCount(), 0);
      }),
    ).pipe(Effect.provide(withUpstreamFeedFile));
  });
});
