/**
 * The desktop app's "Update now" prompt for the fork's own origin (parity I10). Every 6 hours it
 * runs `scripts/agentville/update.ts` in the checkout the app was installed from; on "Update now"
 * it applies the update, reinstalls the app and relaunches. On Windows, which locks the files of a
 * running app, `Update.cmd` does that after the app has closed.
 */
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { msg } from "gt-i18n";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import { m } from "../i18n/messages.ts";
import { isHeadlessTestEnv } from "./AgentvilleDesktopConfig.ts";

/** Written into the app's Resources by `scripts/agentville/install-desktop.ts`. */
const REPO_PATH_RESOURCE = "agentville-repo-path";
const UPDATE_DIR_ENV = "AGENTVILLE_CODE_UPDATE_DIR";
const NODE_VERSION = "26.15.1";
const CHECK_INTERVAL = Duration.hours(6);
const CHECK_TIMEOUT = Duration.minutes(2);
const APPLY_TIMEOUT = Duration.minutes(40);

const CheckReport = Schema.fromJsonString(
  Schema.Struct({
    behindBy: Schema.Number,
    canApply: Schema.Boolean,
    applyBlocked: Schema.optional(Schema.String),
    latest: Schema.optional(Schema.Struct({ sha: Schema.String, short: Schema.String })),
  }),
);
const decodeCheckReport = Schema.decodeUnknownOption(CheckReport);

export type ForkUpdateOutcome =
  | "no-checkout"
  | "up-to-date"
  | "blocked"
  | "later"
  | "failed"
  | "relaunching";

export class AgentvilleDesktopUpdates extends Context.Service<
  AgentvilleDesktopUpdates,
  {
    readonly checkNow: Effect.Effect<ForkUpdateOutcome>;
    readonly start: Effect.Effect<void, never, Scope.Scope>;
  }
>()("@t3tools/desktop/agentville/AgentvilleDesktopUpdates") {}

const { logWarning } = makeComponentLogger("agentville-desktop-updates");

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const fileSystem = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const env = yield* HostProcess.Environment;
  const promptedSha = yield* Ref.make<string | null>(null);

  const readCheckout: Effect.Effect<string | null> = Effect.gen(function* () {
    const fromEnv = env[UPDATE_DIR_ENV]?.trim();
    if (fromEnv) return fromEnv;
    return yield* fileSystem
      .readFileString(environment.path.join(environment.resourcesPath, REPO_PATH_RESOURCE))
      .pipe(
        Effect.map((text) => text.trim() || null),
        Effect.orElseSucceed(() => null),
      );
  });

  /** Runs a fork script under Node 26 in the checkout. A failure to run at all is exit code -1. */
  const runScript = (checkout: string, args: ReadonlyArray<string>, timeout: Duration.Duration) => {
    const vpDir = environment.path.join(environment.homeDirectory, ".local/share/vite-plus/bin");
    // Apps on macOS start without the shell's PATH; on Windows the user's PATH has vp.
    const onWindows = environment.platform === "win32";
    return Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make(
            onWindows ? "vp" : environment.path.join(vpDir, "vp"),
            ["env", "exec", "--node", NODE_VERSION, "--", "node", ...args],
            {
              cwd: checkout,
              ...(onWindows ? {} : { env: { PATH: `${vpDir}:${env.PATH ?? "/usr/bin:/bin"}` } }),
              extendEnv: true,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            },
          ),
        );
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        );
        return { exitCode: Number(exitCode), stdout, stderr };
      }),
    ).pipe(
      Effect.timeout(timeout),
      Effect.catch((error) => Effect.succeed({ exitCode: -1, stdout: "", stderr: String(error) })),
    );
  };

  /** `start` gives the updater its own window, so it outlives this app. */
  const startWindowsUpdate = (checkout: string) =>
    Effect.scoped(
      spawner
        .spawn(
          ChildProcess.make(
            "cmd.exe",
            ["/d", "/c", "start", "Agentville Code update", "scripts\\agentville\\Update.cmd"],
            { cwd: checkout, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
          ),
        )
        .pipe(Effect.flatMap((handle) => handle.exitCode)),
    ).pipe(Effect.ignore);

  const notice = (message: string, detail: string) =>
    electronDialog
      .showMessageBox({ type: "warning", message, detail, buttons: [m(msg("OK"))] })
      .pipe(Effect.ignore);

  const checkNow: Effect.Effect<ForkUpdateOutcome> = Effect.gen(function* () {
    const checkout = yield* readCheckout;
    if (checkout === null) return "no-checkout";
    const checked = yield* runScript(
      checkout,
      ["scripts/agentville/update.ts", "check", "--json"],
      CHECK_TIMEOUT,
    );
    const report = decodeCheckReport(checked.stdout);
    if (Option.isNone(report)) {
      yield* logWarning("update check failed", { detail: checked.stderr.slice(-300) });
      return "failed";
    }
    const { behindBy, canApply, applyBlocked, latest } = report.value;
    if (behindBy <= 0 || latest === undefined) return "up-to-date";
    // One prompt per new version: Later does not bring it back.
    if ((yield* Ref.getAndSet(promptedSha, latest.sha)) === latest.sha) return "later";
    if (!canApply) {
      yield* notice(m(msg("An Agentville Code update is available.")), applyBlocked ?? "");
      return "blocked";
    }
    const answer = yield* electronDialog
      .showMessageBox({
        type: "info",
        message: m(msg("An Agentville Code update is available.")),
        detail: latest.short,
        buttons: [m(msg("Update now")), m(msg("Later"))],
        defaultId: 0,
        cancelId: 1,
      })
      .pipe(
        Effect.map((result) => result.response),
        Effect.orElseSucceed(() => 1),
      );
    if (answer !== 0) return "later";
    if (environment.platform === "win32") {
      yield* startWindowsUpdate(checkout);
      yield* electronApp.quit;
      return "relaunching";
    }
    for (const args of [
      ["scripts/agentville/update.ts", "apply", "--json"],
      ["scripts/agentville/install-desktop.ts", "--build"],
    ]) {
      const result = yield* runScript(checkout, args, APPLY_TIMEOUT);
      if (result.exitCode !== 0) {
        yield* notice(
          m(msg("The update did not finish.")),
          (result.stderr.trim() || result.stdout.trim()).slice(-600),
        );
        return "failed";
      }
    }
    yield* electronApp.relaunch({});
    yield* electronApp.quit;
    return "relaunching";
  });

  const start: Effect.Effect<void, never, Scope.Scope> = Effect.gen(function* () {
    // The installer knows macOS and Windows; a development build has no installed copy to replace.
    if (
      isHeadlessTestEnv(env) ||
      environment.isDevelopment ||
      (environment.platform !== "darwin" && environment.platform !== "win32")
    ) {
      return;
    }
    yield* checkNow.pipe(
      Effect.repeat(Schedule.spaced(CHECK_INTERVAL)),
      Effect.forkScoped,
      Effect.asVoid,
    );
  });

  return AgentvilleDesktopUpdates.of({ checkNow, start });
});

export const layer = Layer.effect(AgentvilleDesktopUpdates, make);
