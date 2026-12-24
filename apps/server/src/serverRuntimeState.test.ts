import { assert, describe, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Runtime from "effect/Runtime";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  BOOT_SERVICE_LAUNCHD_LABEL,
  BOOT_SERVICE_PLIST_FILE,
  BOOT_SERVICE_UNIT_FILE,
  renderBootServicePlist,
  renderBootServiceUnit,
} from "./cloud/bootService.ts";
import { ServiceLauncherHostProcess } from "./cloud/serviceLauncherClient.ts";
import {
  SERVICE_LAUNCHER_CONTEXT_ENV,
  SERVICE_LAUNCHER_PROTOCOL,
  type SupportedLauncherProtocol,
} from "./cloud/serviceProtocol.ts";
import * as ProcessRunner from "./processRunner.ts";
import * as ServerOwnership from "./serverOwnership.ts";
import * as ServerRuntimeState from "./serverRuntimeState.ts";

/** As T3 Code 0.1.17 writes them, shortened: this app's own renderer says nothing about them. */
const T3_CODE_UNITS = {
  darwin: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.t3tools.t3code.service</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/bin:/bin</string>
    <key>T3CODE_HOME</key>
    <string>@@HOME@@</string>
    <key>T3_BOOT_SERVICE_UNIT</key>
    <string>com.t3tools.t3code.service.plist</string>
  </dict>
</dict>
</plist>
`,
  linux: `[Unit]
Description=T3 Code server

[Service]
Type=simple
WorkingDirectory=%h
Environment=T3CODE_HOME="@@HOME@@"
Environment=T3_BOOT_SERVICE_UNIT=t3code.service
Restart=always
`,
};

const startBesideBootService = Effect.fn("test.startBesideBootService")(function* (input: {
  readonly platform: "darwin" | "linux";
  readonly outputs: Readonly<Record<string, { readonly code: number; readonly stdout?: string }>>;
  readonly unitServesOtherHome?: boolean;
  /** T3 Code's own service, instead of this app's. */
  readonly t3CodeService?: boolean;
  readonly withoutServiceState?: boolean;
  readonly pendingUpdateProtocol?: SupportedLauncherProtocol;
  readonly activeVersion?: string;
  readonly environment?: NodeJS.ProcessEnv;
  /**
   * The unit is in an XDG_CONFIG_HOME that this process and the user manager have, or only the
   * manager; or this process has one that the manager, which keeps the unit elsewhere, does not.
   */
  readonly xdgConfigHome?: "both" | "manager" | "this process";
  readonly connected?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-owner-boot-service-" });
  const t3Home = path.join(root, ".t3");
  const serviceHome = input.unitServesOtherHome ? path.join(root, "other") : t3Home;
  for (const home of [t3Home, serviceHome]) {
    yield* fs.makeDirectory(path.join(home, "userdata"), { recursive: true });
  }
  yield* fs.makeDirectory(path.join(serviceHome, "runtime"));
  const activeVersion = input.activeVersion ?? "0.0.42";
  const statePath = path.join(serviceHome, "runtime", "service-state.json");
  yield* fs.writeFileString(
    statePath,
    JSON.stringify({
      protocol: input.pendingUpdateProtocol ?? SERVICE_LAUNCHER_PROTOCOL,
      activeVersion,
      update:
        input.pendingUpdateProtocol !== undefined
          ? {
              id: "handoff",
              fromVersion: activeVersion,
              targetVersion: "0.1.15",
              dbPath: path.join(serviceHome, "userdata", "statev2.sqlite"),
              status: "pending",
            }
          : undefined,
    }),
  );
  if (input.withoutServiceState) yield* fs.remove(statePath);
  const plan = { program: [], baseDir: serviceHome, logPath: "", unitPath: "" };
  const names = input.t3CodeService
    ? { plist: "com.t3tools.t3code.service.plist", unit: "t3code.service" }
    : { plist: BOOT_SERVICE_PLIST_FILE, unit: BOOT_SERVICE_UNIT_FILE };
  const xdg = path.join(root, "xdg");
  const unitPath =
    input.platform === "darwin"
      ? path.join(root, "Library", "LaunchAgents", names.plist)
      : path.join(
          input.xdgConfigHome === "both" || input.xdgConfigHome === "manager"
            ? xdg
            : `${root}/.config`,
          "systemd",
          "user",
          names.unit,
        );
  const unit = input.t3CodeService
    ? T3_CODE_UNITS[input.platform].replace("@@HOME@@", serviceHome)
    : input.platform === "darwin"
      ? renderBootServicePlist(plan, { homeDir: root, environmentPath: "" })
      : renderBootServiceUnit(plan);
  yield* fs.makeDirectory(path.dirname(unitPath), { recursive: true });
  yield* fs.writeFileString(unitPath, unit);

  const probes: string[] = [];
  const runner = ProcessRunner.ProcessRunner.of({
    run: (run) =>
      Effect.gen(function* () {
        const probe = `${path.basename(run.command)} ${run.args.find((arg) => !arg.startsWith("--"))}`;
        // Asks where units are kept. A session without the user bus gets no answer.
        const asksForUnits = probe === "busctl get-property";
        if (!asksForUnits) probes.push(probe);
        const output = !asksForUnits
          ? input.outputs[probe]
          : input.xdgConfigHome === "manager" && run.env?.XDG_RUNTIME_DIR === "/run/user/501"
            ? {
                code: 0,
                stdout: JSON.stringify({
                  data: [`${path.dirname(unitPath)}.control`, path.dirname(unitPath)],
                }),
              }
            : undefined;
        return yield* output === undefined
          ? Effect.fail(
              new ProcessRunner.ProcessSpawnError({
                command: run.command,
                argumentCount: run.args.length,
                cause: new Error("not found"),
              }),
            )
          : Effect.succeed({
              stdout: output.stdout ?? "",
              stderr: "",
              code: ChildProcessSpawner.ExitCode(output.code),
              timedOut: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            });
      }),
  });
  const result = yield* Effect.scoped(
    ServerOwnership.acquireServerOwnership(path.join(t3Home, "userdata", "server-runtime.json")),
  ).pipe(
    Effect.provideService(ProcessRunner.ProcessRunner, runner),
    Effect.provideService(HostProcess.Platform, input.platform),
    Effect.provideService(HostProcess.UserId, 501),
    Effect.provideService(HostProcess.HomeDirectory, root),
    Effect.provideService(HostProcess.Environment, {
      ...input.environment,
      ...(input.xdgConfigHome === "both" || input.xdgConfigHome === "this process"
        ? { XDG_CONFIG_HOME: xdg }
        : {}),
    }),
    Effect.provideService(ServiceLauncherHostProcess, {
      connected: input.connected ?? false,
      send: () => false,
      on: () => undefined,
      off: () => undefined,
    }),
    Effect.result,
  );
  assert.includeMembers(
    ["launchctl print", "launchctl print-disabled", "systemctl is-active", "systemctl is-enabled"],
    probes,
  );
  // Another home's service, and this server's own launcher, are left out before any question.
  assert.equal(
    probes.length === 0,
    input.unitServesOtherHome === true || (input.connected === true && !input.t3CodeService),
  );
  return { result, t3Home, unitPath };
});

describe("server ownership", () => {
  // An empty home, so no boot service unit installed on this machine is read.
  const layerOwnership = Layer.mergeAll(
    ProcessRunner.layer,
    Layer.effect(
      HostProcess.HomeDirectory,
      Effect.gen(function* () {
        return yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      }),
    ),
    Layer.succeed(HostProcess.Environment, {}),
  ).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
  const makeState = ServerRuntimeState.makePersistedServerRuntimeState({
    config: { host: undefined, devUrl: undefined },
    port: 3773,
  });

  it.effect("lets only one of two racing starts own a state directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-owner-race-" });
      const statePath = path.join(root, "server-runtime.json");
      const attempts = yield* Effect.all(
        [
          ServerOwnership.acquireServerOwnership(statePath).pipe(Effect.result),
          ServerOwnership.acquireServerOwnership(statePath).pipe(Effect.result),
        ],
        { concurrency: "unbounded" },
      );
      assert.equal(attempts.filter((result) => result._tag === "Success").length, 1);
      const refused = attempts.find((result) => result._tag === "Failure");
      assert.equal(refused?.failure._tag, "ServerAlreadyRunningError");
    }).pipe(Effect.provide(layerOwnership)),
  );

  it.effect("reports a server running on the other state directory of a base directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-owner-base-" });
      const userdata = path.join(baseDir, "userdata");
      const dev = path.join(baseDir, "dev");
      assert.isFalse(ServerOwnership.isOtherServerOnBaseDir(baseDir, dev));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* ServerOwnership.holdServerOwnershipLock(
            path.join(userdata, "server-runtime.json"),
          );
          assert.isTrue(ServerOwnership.isOtherServerOnBaseDir(baseDir, dev));
          assert.isFalse(ServerOwnership.isOtherServerOnBaseDir(baseDir, userdata));
        }),
      );
      assert.isFalse(ServerOwnership.isOtherServerOnBaseDir(baseDir, dev));
    }).pipe(Effect.provide(layerOwnership)),
  );

  it.effect("refuses a second owner without touching its record, then allows a restart", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-owner-" });
      const statePath = path.join(root, "server-runtime.json");
      const state = yield* makeState;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const owner = yield* ServerOwnership.acquireServerOwnership(statePath);
          yield* owner.publish(state);
          const before = yield* fs.readFileString(statePath);
          // What tells this app's record from one that T3 Code's server wrote.
          assert.match(before, /"app":\s*"agentville-code"/u);
          assert.match(before, /"ownerId":\s*"[^"]/u);
          const refused = yield* ServerOwnership.acquireServerOwnership(statePath).pipe(
            Effect.flip,
          );
          assert.equal(refused._tag, "ServerAlreadyRunningError");
          assert.include(refused.message, "do not delete it while a server is running");
          assert.equal(yield* fs.readFileString(statePath), before);
        }),
      );
      assert.isFalse(yield* fs.exists(statePath));
      yield* Effect.scoped(ServerOwnership.acquireServerOwnership(statePath));
    }).pipe(Effect.provide(layerOwnership)),
  );

  it.effect("refuses beside a live pre-lock server and ignores a stale record", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-owner-legacy-" });
      const statePath = path.join(root, "server-runtime.json");
      const state = yield* makeState;
      yield* ServerRuntimeState.persistServerRuntimeState({
        path: statePath,
        // Any record time after this process started proves the PID was not reused.
        state: { ...state, startedAt: "2100-01-01T00:00:00.000Z" },
      });
      const refused = yield* Effect.scoped(ServerOwnership.acquireServerOwnership(statePath)).pipe(
        Effect.flip,
      );
      assert.equal(refused._tag, "ServerAlreadyRunningError");
      yield* ServerRuntimeState.persistServerRuntimeState({
        path: statePath,
        state: { ...state, pid: 0 },
      });
      yield* Effect.scoped(ServerOwnership.acquireServerOwnership(statePath));
    }).pipe(Effect.provide(layerOwnership)),
  );

  // Until the new server publishes its own, the old one would name a dead server's PID under a lock
  // that is held, and another process can have that PID by now.
  it.effect("removes the record of a crashed server when it takes the lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-owner-crashed-" });
      const statePath = path.join(root, "server-runtime.json");
      const state = yield* makeState;
      for (const left of [{ ownerId: "crashed" }, { app: undefined, pid: 0 }]) {
        yield* ServerRuntimeState.persistServerRuntimeState({
          path: statePath,
          state: { ...state, ...left },
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const owner = yield* ServerOwnership.acquireServerOwnership(statePath);
            assert.isFalse(yield* fs.exists(statePath));
            yield* owner.publish(state);
            assert.isTrue(yield* fs.exists(statePath));
          }),
        );
      }
    }).pipe(Effect.provide(layerOwnership)),
  );

  describe("beside an installed boot service", () => {
    it.effect.each([3, SERVICE_LAUNCHER_PROTOCOL] as const)(
      "reserves the home between children during a protocol %i update",
      (pendingUpdateProtocol) =>
        Effect.gen(function* () {
          const { result } = yield* startBesideBootService({
            platform: "linux",
            activeVersion: "0.1.14",
            pendingUpdateProtocol,
            outputs: { "systemctl is-active": { code: 0, stdout: "active\n" } },
          });
          assert.equal(result._tag, "Failure");
          if (result._tag !== "Failure") return;
          assert.equal(Runtime.getErrorExitCode(result.failure), 78);
          assert.equal(result.failure._tag, "BootServiceUpdatingError");
        }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    );

    it.effect("refuses an old active or scheduled service even without its runtime record", () =>
      Effect.gen(function* () {
        for (const fixture of [
          {
            platform: "darwin",
            outputs: { "launchctl print": { code: 0 } },
          },
          {
            platform: "darwin",
            outputs: {
              "launchctl print": { code: 113 },
              "launchctl print-disabled": {
                code: 0,
                stdout: `"${BOOT_SERVICE_LAUNCHD_LABEL}" => false`,
              },
            },
          },
          {
            platform: "linux",
            outputs: {
              // Restart= keeps an otherwise disabled service alive during its restart delay.
              "systemctl is-active": { code: 3, stdout: "activating\n" },
              "systemctl is-enabled": { code: 1, stdout: "disabled\n" },
            },
          },
          {
            platform: "linux",
            outputs: {
              "systemctl is-active": { code: 3, stdout: "inactive\n" },
              "systemctl is-enabled": { code: 0, stdout: "enabled\n" },
            },
          },
          {
            platform: "darwin",
            outputs: { "launchctl print": { code: 0 } },
            environment: { [SERVICE_LAUNCHER_CONTEXT_ENV]: "{}" },
          },
        ] as const) {
          const { result, t3Home } = yield* startBesideBootService(fixture);
          assert.equal(result._tag, "Failure");
          if (result._tag !== "Failure") return;
          assert.equal(result.failure._tag, "OlderBootServiceError");
          assert.equal(Runtime.getErrorExitCode(result.failure), 78);
          assert.include(result.failure.message, t3Home);
          assert.include(result.failure.message, "avcode service uninstall --base-dir");
          // Nothing installs or updates a service until there is a release.
          assert.notMatch(result.failure.message, /avcode (?:update|service (?:install|restart))/u);
          assert.include(result.failure.message, "No server was stopped");
        }
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    );

    it.effect("allows lock-aware stable services that are loaded or stopped and enabled", () =>
      Effect.gen(function* () {
        for (const fixture of [
          {
            platform: "linux",
            outputs: { "systemctl is-active": { code: 0, stdout: "active\n" } },
          },
          {
            platform: "darwin",
            outputs: {
              "launchctl print": { code: 0 },
            },
          },
          {
            platform: "linux",
            outputs: {
              "systemctl is-active": { code: 3, stdout: "inactive\n" },
              "systemctl is-enabled": { code: 0, stdout: "enabled\n" },
            },
          },
        ] as const) {
          const { result } = yield* startBesideBootService({ ...fixture, activeVersion: "0.1.0" });
          assert.equal(result._tag, "Success");
        }
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    );

    it.effect("allows services that cannot compete for this home", () =>
      Effect.gen(function* () {
        const outputs = {
          "launchctl print": { code: 0 },
        };
        for (const fixture of [
          { platform: "darwin", outputs, unitServesOtherHome: true },
          {
            platform: "darwin",
            outputs,
            environment: { [SERVICE_LAUNCHER_CONTEXT_ENV]: "{}" },
            connected: true,
            pendingUpdateProtocol: SERVICE_LAUNCHER_PROTOCOL,
          },
          {
            platform: "darwin",
            outputs: {
              "launchctl print": { code: 113 },
              "launchctl print-disabled": {
                code: 0,
                stdout: `"${BOOT_SERVICE_LAUNCHD_LABEL}" => disabled`,
              },
            },
          },
          {
            platform: "linux",
            pendingUpdateProtocol: SERVICE_LAUNCHER_PROTOCOL,
            outputs: {
              "systemctl is-active": { code: 3, stdout: "inactive\n" },
              "systemctl is-enabled": { code: 1, stdout: "disabled\n" },
            },
          },
        ] as const) {
          const { result } = yield* startBesideBootService(fixture);
          assert.equal(result._tag, "Success");
        }
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    );

    // Reached only when someone points this app at T3 Code's folder, by variable or by flag.
    it.effect.each([
      { platform: "darwin", outputs: { "launchctl print": { code: 0 } } },
      {
        platform: "darwin",
        outputs: {
          "launchctl print": { code: 113 },
          "launchctl print-disabled": { code: 0, stdout: "" },
        },
      },
      {
        platform: "linux",
        outputs: { "systemctl is-active": { code: 3, stdout: "activating\n" } },
      },
      {
        platform: "linux",
        outputs: {
          "systemctl is-active": { code: 3, stdout: "inactive\n" },
          "systemctl is-enabled": { code: 0, stdout: "enabled\n" },
        },
        xdgConfigHome: "both",
      },
      { platform: "linux", outputs: {}, xdgConfigHome: "manager" },
      { platform: "linux", outputs: {}, xdgConfigHome: "this process" },
      // A manager that does not answer proves nothing, and neither does a missing state file.
      { platform: "darwin", outputs: {} },
      { platform: "linux", outputs: {}, withoutServiceState: true },
      // Started from a terminal inside T3 Code, which leaks its launcher's variables.
      {
        platform: "darwin",
        outputs: { "launchctl print": { code: 0 } },
        environment: { [SERVICE_LAUNCHER_CONTEXT_ENV]: "{}" },
        connected: true,
      },
    ] as const)("refuses a home that T3 Code's own service serves (%#)", (fixture) =>
      Effect.gen(function* () {
        // 0.1.0 takes the ownership lock, 0.0.42 does not, and neither may share a home.
        for (const activeVersion of ["0.0.42", "0.1.0"]) {
          const { result, t3Home, unitPath } = yield* startBesideBootService({
            ...fixture,
            activeVersion,
            t3CodeService: true,
          });
          assert.equal(result._tag, "Failure");
          if (result._tag !== "Failure") return;
          assert.equal(result.failure._tag, "T3CodeBootServiceError");
          assert.equal(Runtime.getErrorExitCode(result.failure), 78);
          assert.include(result.failure.message, t3Home);
          assert.include(result.failure.message, "without AGENTVILLE_CODE_HOME");
          assert.include(result.failure.message, `t3 service uninstall --base-dir "${t3Home}"`);
          assert.include(
            result.failure.message,
            fixture.platform === "darwin"
              ? "`launchctl bootout gui/501/com.t3tools.t3code.service`"
              : "`systemctl --user disable --now t3code.service`",
          );
          assert.include(result.failure.message, `delete "${unitPath}"`);
        }
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    );

    it.effect.each([
      {
        platform: "darwin",
        outputs: { "launchctl print": { code: 0 } },
        unitServesOtherHome: true,
      },
      {
        platform: "darwin",
        outputs: {
          "launchctl print": { code: 113 },
          "launchctl print-disabled": {
            code: 0,
            stdout: '"com.t3tools.t3code.service" => disabled',
          },
        },
      },
      {
        platform: "linux",
        outputs: {
          "systemctl is-active": { code: 3, stdout: "inactive\n" },
          "systemctl is-enabled": { code: 1, stdout: "disabled\n" },
        },
      },
    ] as const)("allows T3 Code's service when it is off or serves another home (%#)", (fixture) =>
      Effect.gen(function* () {
        const { result } = yield* startBesideBootService({ ...fixture, t3CodeService: true });
        assert.equal(result._tag, "Success");
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    );
  });
});
