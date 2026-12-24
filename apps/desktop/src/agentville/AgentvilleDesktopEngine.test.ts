// oxlint-disable effecttsgo/node-builtin-import -- Test uses a real loopback node:http server and temp filesystem to verify attach-only engine probing without touching the live engine.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { lsofPortHolderCommand } from "@t3tools/shared/portHolder";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";
import type * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import {
  AGENTVILLE_ENGINE_LOG_ENV,
  AGENTVILLE_ENGINE_URL_ENV,
  AGENTVILLE_HEADLESS_TEST_ENV,
  AGENTVILLE_LAUNCHD_LABEL_ENV,
} from "./AgentvilleDesktopConfig.ts";
import * as AgentvilleDesktopEngine from "./AgentvilleDesktopEngine.ts";

type FakeMode = "running" | "refused" | "locked" | "newer-data" | "other-program" | "down";

interface FakeEngineServer {
  readonly baseUrl: string;
  setMode: (mode: FakeMode) => void;
  close: () => Promise<void>;
}

async function startFakeEngineServer(): Promise<FakeEngineServer> {
  let mode: FakeMode = "running";
  const server = NodeHttp.createServer((req, res) => {
    if (mode === "down") {
      req.socket.destroy();
      return;
    }
    if (mode === "other-program") {
      res.writeHead(404, { "content-type": "text/html" });
      res.end("<h1>Someone else's page</h1>");
      return;
    }
    if (req.url === "/api/engine") {
      const refusal = {
        ...(mode === "locked" && { code: "locked", message: "raw", holder: { pid: 99 } }),
        ...(mode === "newer-data" && { code: "newer-data", message: "raw" }),
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          mode === "running"
            ? { engine: "agentville", state: "running", version: "1.2.3", pid: 4242 }
            : {
                engine: "agentville",
                state: "refused",
                version: "1.2.3",
                pid: 4242,
                ...("code" in refusal && { refusal }),
              },
        ),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected TCP address");
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    setMode: (next) => {
      mode = next;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface SpawnedCall {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

function makeTestHarness(options: {
  readonly baseUrl: string;
  readonly platform?: NodeJS.Platform;
  readonly homeDirectory: string;
  readonly env?: Record<string, string | undefined>;
  readonly dialogResponse?: number;
  readonly launchctlExitCode?: number;
  readonly launchctlStderr?: string;
  /** What lsof prints about the port, or null for this computer's own. */
  readonly lsof?: string | null;
}) {
  const spawned: SpawnedCall[] = [];
  const dialogs: Electron.MessageBoxOptions[] = [];
  const revealedPaths: string[] = [];
  const windowCommands: DesktopWindow.MainWindowContentsCommand[] = [];

  const envLayer = DesktopEnvironment.layer({
    dirname: "/repo/apps/desktop/dist-electron",
    homeDirectory: options.homeDirectory,
    platform: options.platform ?? "darwin",
    processArch: "arm64",
    appVersion: "0.1.0",
    appPath: "/repo",
    isPackaged: false,
    resourcesPath: "/repo/resources",
    runningUnderArm64Translation: false,
  });

  const fakeSpawner = (real: ChildProcessSpawner.ChildProcessSpawner["Service"]) =>
    ChildProcessSpawner.make((command) => {
      if (command._tag !== "StandardCommand") {
        return Effect.die("expected StandardCommand");
      }
      spawned.push({
        command: command.command,
        args: command.args.map((arg) => String(arg)),
      });
      if (command.command.endsWith("/lsof") && options.lsof === null) return real.spawn(command);
      const exitCode = options.launchctlExitCode ?? 0;
      const stderr = options.launchctlStderr ?? "";
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(99999),
          stdin: undefined as never,
          stdout:
            command.command.endsWith("/lsof") && options.lsof
              ? Stream.succeed(new TextEncoder().encode(options.lsof))
              : Stream.empty,
          stderr: stderr ? Stream.succeed(new TextEncoder().encode(stderr)) : Stream.empty,
          all: Stream.empty,
          getInputFd: () => undefined as never,
          getOutputFd: () => Stream.empty,
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
          exitStatus: Effect.succeed({
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(exitCode),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });
  const spawnerLayer = Layer.effect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.map(ChildProcessSpawner.ChildProcessSpawner, fakeSpawner),
  );

  const dialogLayer = Layer.succeed(ElectronDialog.ElectronDialog, {
    pickFolder: () => Effect.succeedNone,
    pickFiles: () => Effect.succeed([]),
    showMessageBox: (boxOptions) => {
      dialogs.push(boxOptions);
      return Effect.succeed({
        response: options.dialogResponse ?? 1,
        checkboxChecked: false,
      });
    },
    showMessageBoxSync: () => Effect.succeed(options.dialogResponse ?? 1),
    showErrorBox: () => Effect.void,
  } satisfies ElectronDialog.ElectronDialog["Service"]);

  const shellLayer = Layer.succeed(ElectronShell.ElectronShell, {
    openExternal: () => Effect.succeed(true),
    openSystemSettings: () => Effect.succeed(true),
    copyText: () => Effect.void,
    showItemInFolder: (target) =>
      Effect.sync(() => {
        revealedPaths.push(target);
      }),
  } satisfies ElectronShell.ElectronShell["Service"]);

  const windowLayer = Layer.succeed(DesktopWindow.DesktopWindow, {
    createMain: Effect.die("unexpected createMain"),
    ensureMain: Effect.die("unexpected ensureMain"),
    revealOrCreateMain: Effect.die("unexpected revealOrCreateMain"),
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
      Effect.sync(() => {
        windowCommands.push(cmd);
      }),
    syncAppearance: Effect.void,
  } satisfies DesktopWindow.DesktopWindow["Service"]);

  const hostLayer = Layer.mergeAll(
    Layer.succeed(HostProcess.Environment, {
      [AGENTVILLE_ENGINE_URL_ENV]: options.baseUrl,
      ...options.env,
    }),
    Layer.succeed(HostProcess.UserId, 501),
  );

  const fullLayer = AgentvilleDesktopEngine.layer.pipe(
    Layer.provideMerge(DesktopState.layer),
    Layer.provideMerge(envLayer),
    Layer.provideMerge(dialogLayer),
    Layer.provideMerge(shellLayer),
    Layer.provideMerge(windowLayer),
    Layer.provideMerge(spawnerLayer),
    Layer.provideMerge(hostLayer),
    Layer.provideMerge(NodeHttpClient.layerUndici),
    Layer.provideMerge(NodeServices.layer),
  );

  return { fullLayer, spawned, dialogs, revealedPaths, windowCommands };
}

describe("AgentvilleDesktopEngine", () => {
  it.effect("[parity:I1] attaches to a running loopback engine and never spawns it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = yield* Effect.acquireRelease(
          Effect.promise(() => startFakeEngineServer()),
          (server) => Effect.promise(() => server.close()),
        );
        const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-engine-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
        );

        const harness = makeTestHarness({ baseUrl: fake.baseUrl, homeDirectory: homeDir });
        yield* Effect.gen(function* () {
          const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
          const ok = yield* engine.probe;
          assert.deepStrictEqual(ok, { health: "ok", pid: 4242, version: "1.2.3" });

          fake.setMode("refused");
          const refused = yield* engine.probe;
          assert.strictEqual(refused.health, "refused");

          fake.setMode("down");
          const down = yield* engine.probe;
          assert.strictEqual(down.health, "down");
        }).pipe(Effect.provide(harness.fullLayer));

        // Probing never spawns any process.
        assert.strictEqual(harness.spawned.length, 0);
      }),
    ),
  );

  it.effect(
    "[parity:I2] restarts engine exclusively via launchctl kickstart -k and offers restart after two missed probes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fake = yield* Effect.acquireRelease(
            Effect.promise(() => startFakeEngineServer()),
            (server) => Effect.promise(() => server.close()),
          );
          const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-restart-"));
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
          );

          const harness = makeTestHarness({
            baseUrl: fake.baseUrl,
            homeDirectory: homeDir,
            env: { [AGENTVILLE_LAUNCHD_LABEL_ENV]: "local.agentville.server" },
            dialogResponse: 0,
          });

          yield* Effect.gen(function* () {
            const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
            // A healthy probe never prompts.
            assert.strictEqual(yield* engine.checkHealthTransition, "ok");
            assert.strictEqual(harness.dialogs.length, 0);

            // Two missed probes offer the dialog once; "Restart Engine" (0) runs launchctl kickstart -k.
            fake.setMode("down");
            assert.strictEqual(yield* engine.checkHealthTransition, "down");
            assert.strictEqual(harness.dialogs.length, 0);
            assert.strictEqual(yield* engine.checkHealthTransition, "down");
            assert.strictEqual(harness.dialogs.length, 1);
            assert.deepStrictEqual(harness.dialogs[0]?.buttons, ["Restart Engine", "Later"]);
            assert.deepStrictEqual(harness.spawned, [
              {
                command: "launchctl",
                args: ["kickstart", "-k", "gui/501/local.agentville.server"],
              },
            ]);
            assert.deepStrictEqual(harness.windowCommands, ["reload"]);

            // Staying down does not spam another dialog.
            assert.strictEqual(yield* engine.checkHealthTransition, "down");
            assert.strictEqual(harness.dialogs.length, 1);

            // Recovering re-arms the outage prompt.
            fake.setMode("running");
            assert.strictEqual(yield* engine.checkHealthTransition, "ok");
            fake.setMode("down");
            assert.strictEqual(yield* engine.checkHealthTransition, "down");
            assert.strictEqual(yield* engine.checkHealthTransition, "down");
            assert.strictEqual(harness.dialogs.length, 2);
          }).pipe(Effect.provide(harness.fullLayer));
        }),
      ),
  );

  it.effect("says once for each reason why the engine doesn't run, and what to do", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = yield* Effect.acquireRelease(
          Effect.promise(() => startFakeEngineServer()),
          (server) => Effect.promise(() => server.close()),
        );
        const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-reason-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
        );
        const { port } = new URL(fake.baseUrl);
        const harness = makeTestHarness({
          baseUrl: fake.baseUrl,
          homeDirectory: homeDir,
          lsof: "p812\ncpython3\nf5\n",
        });
        const told = () => harness.dialogs.map(({ message, detail }) => `${message} ${detail}`);

        yield* Effect.gen(function* () {
          const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
          // Twice, 15 seconds apart: the engine may still be starting.
          fake.setMode("locked");
          assert.strictEqual(yield* engine.checkHealthTransition, "refused");
          assert.strictEqual(yield* engine.checkHealthTransition, "refused");
          fake.setMode("running");
          assert.strictEqual(yield* engine.checkHealthTransition, "ok");
          assert.deepStrictEqual(told(), []);

          const taken = `Another program has port ${port}, which the Agentville engine needs. Quit python3 (process 812). The engine then starts by itself.`;
          const locked =
            "Another Agentville engine is already running (process 99). Quit that one. This engine then starts by itself.";
          const newer =
            "A newer version of Agentville wrote this data. Update Agentville Code, then restart its engine.";
          for (const mode of ["other-program", "locked", "other-program", "newer-data"] as const) {
            fake.setMode(mode);
            for (let probe = 0; probe < 4; probe++) {
              assert.strictEqual(yield* engine.checkHealthTransition, "refused");
            }
          }
          assert.deepStrictEqual(told(), [taken, locked, newer]);
          assert.deepStrictEqual(harness.dialogs[0]?.buttons, ["OK"]);

          // It ran in between, so the same reason is news again.
          fake.setMode("running");
          yield* engine.checkHealthTransition;
          fake.setMode("locked");
          for (let probe = 0; probe < 3; probe++) yield* engine.checkHealthTransition;
          assert.deepStrictEqual(told(), [taken, locked, newer, locked]);

          // A reason this app doesn't know: the engine's own words are not shown.
          fake.setMode("refused");
          for (let probe = 0; probe < 3; probe++) yield* engine.checkHealthTransition;
          assert.strictEqual(harness.dialogs.length, 4);
        }).pipe(Effect.provide(harness.fullLayer));
        // It asked who has the port, and restarted or stopped nothing.
        assert.deepStrictEqual(
          harness.spawned.map(({ command }) => command),
          ["/usr/sbin/lsof"],
        );
      }),
    ),
  );

  // Windows is not asked, and minimal Linux systems have no lsof: then there is no name to tell.
  it.live("asks this computer's own system who has the port", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = yield* Effect.acquireRelease(
          Effect.promise(() => startFakeEngineServer()),
          (server) => Effect.promise(() => server.close()),
        );
        const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-real-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
        );
        const platform = yield* HostProcess.Platform;
        const harness = makeTestHarness({
          baseUrl: fake.baseUrl,
          homeDirectory: homeDir,
          platform,
          lsof: null,
        });
        fake.setMode("other-program");
        yield* Effect.gen(function* () {
          const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
          for (let probe = 0; probe < 3; probe++) yield* engine.checkHealthTransition;
        }).pipe(Effect.provide(harness.fullLayer));
        const canAsk =
          platform !== "win32" && NodeFS.existsSync(lsofPortHolderCommand(platform, 1).command);
        assert.match(
          harness.dialogs.map(({ detail }) => detail).join(),
          canAsk
            ? new RegExp(`^Quit \\S.* \\(process ${String(process.pid)}\\)\\. The engine`)
            : /^Quit that program\. The engine/,
        );
      }),
    ),
  );

  it.effect("names the silent program that a restart can't get past, once", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = yield* Effect.acquireRelease(
          Effect.promise(() => startFakeEngineServer()),
          (server) => Effect.promise(() => server.close()),
        );
        const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-silent-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
        );
        const { port } = new URL(fake.baseUrl);
        const taken = `Another program has port ${port}, which the Agentville engine needs. Quit python3 (process 812). The engine then starts by itself.`;
        const told = Effect.fnUntraced(function* (input: {
          readonly lsof: string;
          readonly dialogResponse: number;
        }) {
          const harness = makeTestHarness({
            baseUrl: fake.baseUrl,
            homeDirectory: homeDir,
            env: { [AGENTVILLE_LAUNCHD_LABEL_ENV]: "local.agentville.server" },
            ...input,
          });
          fake.setMode("down");
          return yield* Effect.gen(function* () {
            const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
            const after: number[] = [];
            for (let probe = 0; probe < 12; probe++) {
              yield* engine.checkHealthTransition;
              after.push(harness.dialogs.length);
              // Once more, from the menu: the same program still has the port, which is known.
              if (input.dialogResponse === 0 && probe === 5) yield* engine.restartEngine;
            }
            // The first dialog offers the restart.
            const reasons = harness.dialogs.slice(1);
            return {
              reasons: reasons.map(({ message, detail }) => `${message} ${detail}`),
              after,
            };
          }).pipe(Effect.provide(harness.fullLayer));
        });

        const held = { lsof: "p812\ncpython3\nf5\n", dialogResponse: 0 };
        assert.deepStrictEqual(yield* told(held), {
          reasons: [taken],
          // The restart after the second probe, the reason three probes later.
          after: [0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2],
        });
        // Nobody asked for a restart, or nobody is known to have the port.
        assert.deepStrictEqual((yield* told({ ...held, dialogResponse: 1 })).reasons, []);
        assert.deepStrictEqual((yield* told({ ...held, lsof: "" })).reasons, []);
        // Our own engine has it, busy or stuck.
        const engineDir = NodePath.join(homeDir, ".config", "agentville");
        NodeFS.mkdirSync(engineDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(engineDir, "engine.lock"),
          JSON.stringify({ pid: 812, port: Number(port) }),
        );
        assert.deepStrictEqual((yield* told(held)).reasons, []);
      }),
    ),
  );

  it.effect("never takes its own engine for another program, however that answers", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = yield* Effect.acquireRelease(
          Effect.promise(() => startFakeEngineServer()),
          (server) => Effect.promise(() => server.close()),
        );
        const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-own-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
        );
        const engineDir = NodePath.join(homeDir, ".config", "agentville");
        NodeFS.mkdirSync(engineDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(engineDir, "engine.lock"),
          JSON.stringify({ pid: 812, port: Number(new URL(fake.baseUrl).port) }),
        );
        for (const lsof of ["p812\ncnode\nf5\n", ""]) {
          const harness = makeTestHarness({ baseUrl: fake.baseUrl, homeDirectory: homeDir, lsof });
          fake.setMode("other-program");
          yield* Effect.gen(function* () {
            const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
            for (let probe = 0; probe < 4; probe++) yield* engine.checkHealthTransition;
          }).pipe(Effect.provide(harness.fullLayer));
          assert.strictEqual(harness.spawned.length, 1);
          assert.deepStrictEqual(harness.dialogs, []);
        }
      }),
    ),
  );

  it.effect("[parity:I2] skips offer-restart dialog when headless or quitting", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-headless-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
        );

        const headlessHarness = makeTestHarness({
          baseUrl: "http://127.0.0.1:1",
          homeDirectory: homeDir,
          env: { [AGENTVILLE_HEADLESS_TEST_ENV]: "1" },
          dialogResponse: 0,
        });

        yield* Effect.gen(function* () {
          const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
          assert.strictEqual(yield* engine.offerRestartDialog(), "skipped");
        }).pipe(Effect.provide(headlessHarness.fullLayer));
        assert.strictEqual(headlessHarness.dialogs.length, 0);

        const quittingHarness = makeTestHarness({
          baseUrl: "http://127.0.0.1:1",
          homeDirectory: homeDir,
          dialogResponse: 0,
        });
        yield* Effect.gen(function* () {
          const state = yield* DesktopState.DesktopState;
          const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
          yield* Ref.set(state.quitting, true);
          assert.strictEqual(yield* engine.offerRestartDialog(), "skipped");
        }).pipe(Effect.provide(quittingHarness.fullLayer));
        assert.strictEqual(quittingHarness.dialogs.length, 0);
      }),
    ),
  );

  it.effect(
    "[parity:I4] [parity:I7] reveals engine log from launchd plist and reports restart failure with log path",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-desk-log-"));
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => NodeFS.rmSync(homeDir, { recursive: true, force: true })),
          );

          const logFile = NodePath.join(homeDir, "engine-stderr.log");
          NodeFS.writeFileSync(logFile, "engine started\n");

          const harness = makeTestHarness({
            baseUrl: "http://127.0.0.1:1",
            homeDirectory: homeDir,
            env: { [AGENTVILLE_ENGINE_LOG_ENV]: logFile },
            dialogResponse: 0,
            launchctlExitCode: 3,
            launchctlStderr: "Could not find service local.agentville.server",
          });

          yield* Effect.gen(function* () {
            const engine = yield* AgentvilleDesktopEngine.AgentvilleDesktopEngine;
            const revealed = yield* engine.showEngineLog;
            assert.strictEqual(revealed, logFile);
            assert.deepStrictEqual(harness.revealedPaths, [logFile]);

            const outcome = yield* engine.offerRestartDialog();
            assert.strictEqual(outcome, "failed");
            assert.strictEqual(harness.dialogs.length, 2);
            assert.include(harness.dialogs[1]?.detail ?? "", "Could not find service");
            assert.include(harness.dialogs[1]?.detail ?? "", logFile);
          }).pipe(Effect.provide(harness.fullLayer));
        }),
      ),
  );
});
