/**
 * Attach-only desktop Agentville engine service (parity I1, I2, I4, I7).
 * Never spawns or supervises the engine; restarts ask launchd (`launchctl kickstart -k`).
 */
import { engineHasPort, engineLockFile } from "@t3tools/shared/agentvilleEngineLock";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { lsofPortHolderCommand, parseLsofPortHolder } from "@t3tools/shared/portHolder";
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
import { msg } from "gt-i18n";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import { m } from "../i18n/messages.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import {
  AGENTVILLE_VIA,
  AGENTVILLE_VIA_HEADER,
  buildLaunchdRestartCommand,
  isHeadlessTestEnv,
  launchdPlistPath,
  resolveAgentvilleEngineBaseUrl,
  resolveEngineLogPath,
  resolveLaunchdLabel,
} from "./AgentvilleDesktopConfig.ts";
export type DesktopEngineHealth = "ok" | "refused" | "down";

/** Why a `refused` engine doesn't run: `pid` is the other engine's. */
export type DesktopEngineRefusal =
  | { readonly reason: "port-taken" }
  | { readonly reason: "locked"; readonly pid: number | null }
  | { readonly reason: "newer-data" };

export interface DesktopEngineProbeResult {
  readonly health: DesktopEngineHealth;
  readonly pid: number | null;
  readonly version: string | null;
  /** Missing for a reason this app doesn't know. */
  readonly refusal?: DesktopEngineRefusal;
}

export interface DesktopEngineRestartResult {
  readonly ok: boolean;
  readonly command: string | null;
  readonly detail: string;
}

export type OfferRestartOutcome = "restarted" | "later" | "failed" | "skipped";

export class AgentvilleDesktopEngine extends Context.Service<
  AgentvilleDesktopEngine,
  {
    readonly baseUrl: string;
    readonly launchdLabel: string;
    readonly probe: Effect.Effect<DesktopEngineProbeResult>;
    readonly resolveLogPath: Effect.Effect<string>;
    readonly restartEngine: Effect.Effect<DesktopEngineRestartResult>;
    readonly showEngineLog: Effect.Effect<string>;
    readonly offerRestartDialog: (reason?: string) => Effect.Effect<OfferRestartOutcome>;
    readonly checkHealthTransition: Effect.Effect<DesktopEngineHealth>;
    readonly startHealthMonitor: Effect.Effect<void, never, Scope.Scope>;
  }
>()("@t3tools/desktop/agentville/AgentvilleDesktopEngine") {}

const EngineInfoResponse = Schema.Struct({
  engine: Schema.String,
  state: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  pid: Schema.optional(Schema.Number),
  refusal: Schema.optional(
    Schema.Struct({ code: Schema.String, holder: Schema.optional(Schema.Unknown) }),
  ),
});
const decodeEngineInfo = Schema.decodeUnknownOption(EngineInfoResponse);
const decodeRefusalHolder = Schema.decodeUnknownOption(Schema.Struct({ pid: Schema.Number }));

const readRefusal = (refusal: (typeof EngineInfoResponse.Type)["refusal"]) => {
  if (refusal?.code === "newer-data") return { reason: "newer-data" } as const;
  if (refusal?.code !== "locked") return undefined;
  const holder = Option.getOrUndefined(decodeRefusalHolder(refusal.holder));
  return { reason: "locked", pid: holder?.pid ?? null } as const;
};

const PROBE_TIMEOUT = Duration.seconds(2);
const HEALTH_POLL_INTERVAL = Duration.seconds(15);
const RESTART_COMMAND_TIMEOUT = Duration.seconds(10);
const DOWNS_BEFORE_PROMPT = 2;
/** Half a minute: an engine may take that long to start. */
const REFUSALS_BEFORE_PROMPT = 3;
const PORT_HOLDER_TIMEOUT = Duration.seconds(5);

const { logInfo, logWarning } = makeComponentLogger("agentville-desktop-engine");

interface HealthTrackerState {
  readonly consecutiveDowns: number;
  readonly promptedForOutage: boolean;
  /** The reason of the last probes, how many gave it, and the ones told since the engine ran. */
  readonly refusal: string | null;
  readonly consecutiveRefusals: number;
  readonly told: ReadonlyArray<string>;
  /** Silent probes since a restart was asked for, or null. */
  readonly downsAfterRestart: number | null;
}
const NOTHING_WRONG: HealthTrackerState = {
  consecutiveDowns: 0,
  promptedForOutage: false,
  refusal: null,
  consecutiveRefusals: 0,
  told: [],
  downsAfterRestart: null,
};

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopState = yield* DesktopState.DesktopState;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const electronShell = yield* ElectronShell.ElectronShell;
  const fileSystem = yield* FileSystem.FileSystem;
  const httpClient = yield* HttpClient.HttpClient;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const env = yield* HostProcess.Environment;
  const userId = yield* HostProcess.UserId;

  const baseUrl = resolveAgentvilleEngineBaseUrl(env);
  const launchdLabel = resolveLaunchdLabel(env);
  const headless = isHeadlessTestEnv(env);
  const lockFile = engineLockFile(env, environment.homeDirectory, environment.path.join);
  const trackerRef = yield* Ref.make(NOTHING_WRONG);
  const probe: Effect.Effect<DesktopEngineProbeResult> = Effect.gen(function* () {
    const response = yield* httpClient.execute(
      HttpClientRequest.get(`${baseUrl}/api/engine`).pipe(
        HttpClientRequest.setHeaders({
          accept: "application/json",
          origin: baseUrl,
          [AGENTVILLE_VIA_HEADER]: AGENTVILLE_VIA,
        }),
      ),
    );
    const body = yield* response.json.pipe(Effect.option);
    const info = Option.flatMap(body, decodeEngineInfo);
    if (Option.isNone(info) || response.status !== 200) {
      return {
        health: "refused",
        pid: null,
        version: null,
        refusal: { reason: "port-taken" },
      } as const;
    }
    const isRunning =
      info.value.engine === "agentville" &&
      (info.value.state === undefined || info.value.state === "running");
    const refusal = isRunning ? undefined : readRefusal(info.value.refusal);
    return {
      health: isRunning ? "ok" : "refused",
      pid: info.value.pid ?? null,
      version: info.value.version ?? null,
      ...(refusal && { refusal }),
    } as const;
  }).pipe(
    Effect.scoped,
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.timeout(PROBE_TIMEOUT),
    Effect.orElseSucceed((): DesktopEngineProbeResult => ({
      health: "down",
      pid: null,
      version: null,
    })),
  );

  const resolveLogPath: Effect.Effect<string> = Effect.gen(function* () {
    let plistXml: string | undefined;
    let legacyLogExists = false;
    if (environment.platform === "darwin") {
      const plist = launchdPlistPath(environment.path, environment.homeDirectory, launchdLabel);
      plistXml = yield* fileSystem
        .readFileString(plist)
        .pipe(Effect.orElseSucceed(() => undefined));
      const legacyLog = environment.path.join(
        environment.homeDirectory,
        "Library",
        "Application Support",
        "Agentville",
        "server.log",
      );
      legacyLogExists = yield* fileSystem.exists(legacyLog).pipe(Effect.orElseSucceed(() => false));
    }
    return resolveEngineLogPath({
      path: environment.path,
      env,
      platform: environment.platform,
      homeDirectory: environment.homeDirectory,
      fallbackLogDir: environment.logDir,
      plistXml,
      legacyLogExists,
    });
  });

  const showEngineLog: Effect.Effect<string> = Effect.gen(function* () {
    const logPath = yield* resolveLogPath;
    const exists = yield* fileSystem.exists(logPath).pipe(Effect.orElseSucceed(() => false));
    const target = exists ? logPath : environment.path.dirname(logPath);
    yield* electronShell.showItemInFolder(target);
    yield* logInfo("revealed engine log", { target, exists });
    return target;
  });

  const restartEngine: Effect.Effect<DesktopEngineRestartResult> = Effect.gen(function* () {
    const restartCmd = buildLaunchdRestartCommand({
      platform: environment.platform,
      label: launchdLabel,
      uid: userId,
    });
    if (restartCmd === null) {
      return {
        ok: false,
        command: null,
        detail:
          environment.platform === "win32"
            ? "To restart the engine, run Stop.cmd, then Start.cmd, in the checkout's scripts\\agentville folder."
            : "Agentville Code is attach-only and restarts the engine through macOS launchd. Restart the Agentville engine where it is supervised.",
      };
    }
    const formatted = `${restartCmd.command} ${restartCmd.args.join(" ")}`;
    yield* logInfo("requesting engine restart via launchd", { label: launchdLabel });

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make(restartCmd.command, [...restartCmd.args], {
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          }),
        );
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        );
        if (exitCode === 0) {
          yield* Ref.update(trackerRef, (current) => ({ ...current, downsAfterRestart: 0 }));
          return {
            ok: true,
            command: formatted,
            detail: `Asked launchd to restart ${launchdLabel}.`,
          };
        }
        const message =
          stderr.trim() || stdout.trim() || `launchctl exited with code ${String(exitCode)}.`;
        yield* logWarning("launchd engine restart failed", {
          label: launchdLabel,
          exitCode: Number(exitCode),
          detail: message,
        });
        return {
          ok: false,
          command: formatted,
          detail: message,
        };
      }),
    ).pipe(
      Effect.timeout(RESTART_COMMAND_TIMEOUT),
      Effect.catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        return logWarning("launchd engine restart error", {
          label: launchdLabel,
          detail: message,
        }).pipe(
          Effect.as({
            ok: false,
            command: formatted,
            detail: message,
          }),
        );
      }),
    );
  });

  const offerRestartDialog = Effect.fn("agentville.desktop.offerRestartDialog")(function* (
    reason?: string,
  ): Effect.fn.Return<OfferRestartOutcome> {
    if (headless || (yield* Ref.get(desktopState.quitting))) {
      return "skipped";
    }
    const logPath = yield* resolveLogPath;
    const detailLines = [
      reason ?? `The Agentville engine at ${baseUrl} stopped responding.`,
      environment.platform === "win32"
        ? "Agentville Code never spawns the engine itself. Run Start.cmd in the checkout's scripts\\agentville folder to start it."
        : `Agentville Code never spawns the engine itself; Restart Engine asks launchd (${launchdLabel}) to restart it.`,
      `Log: ${logPath}`,
    ];
    const response = yield* electronDialog
      .showMessageBox({
        type: "warning",
        title: m(msg("Agentville Engine Stopped")),
        message: m(msg("Agentville's engine stopped responding.")),
        detail: detailLines.join("\n\n"),
        buttons: [m(msg("Restart Engine")), m(msg("Later"))],
        defaultId: 0,
        cancelId: 1,
      })
      .pipe(
        Effect.map((result) => result.response),
        Effect.orElseSucceed(() => 1),
      );
    if (response !== 0) {
      return "later";
    }
    const restarted = yield* restartEngine;
    if (!restarted.ok) {
      yield* electronDialog
        .showMessageBox({
          type: "warning",
          title: m(msg("Could Not Restart Engine")),
          message: m(msg("Could not restart the Agentville engine.")),
          detail: `${restarted.detail}\n\nLog: ${logPath}`,
          buttons: [m(msg("OK"))],
        })
        .pipe(Effect.ignore);
      return "failed";
    }
    yield* desktopWindow.runMainContentsCommand("reload").pipe(Effect.ignore);
    return "restarted";
  });

  /** Null also on Windows, and when the system doesn't tell this user. It asks once per dialog. */
  const findPortHolder = (port: number) =>
    environment.platform === "win32"
      ? Effect.succeed(null)
      : Effect.scoped(
          Effect.gen(function* () {
            const { command, args } = lsofPortHolderCommand(environment.platform, port);
            const handle = yield* spawner.spawn(
              ChildProcess.make(command, args, {
                stdin: "ignore",
                stdout: "pipe",
                stderr: "ignore",
              }),
            );
            return parseLsofPortHolder(yield* Stream.mkString(Stream.decodeText(handle.stdout)));
          }),
        ).pipe(
          Effect.timeout(PORT_HOLDER_TIMEOUT),
          Effect.orElseSucceed(() => null),
        );

  /**
   * The same words as in the village and the list (apps/web notices/engineProblem.ts). Null when our
   * own engine has the port after all, and when `silent` leaves open whether anything has it.
   */
  const explainRefusal = Effect.fnUntraced(function* (
    refusal: DesktopEngineRefusal,
    silent: boolean,
  ) {
    if (refusal.reason === "newer-data") {
      return {
        message: m(msg("A newer version of Agentville wrote this data.")),
        detail: m(msg("Update Agentville Code, then restart its engine.")),
      };
    }
    if (refusal.reason === "locked") {
      return {
        message:
          refusal.pid === null
            ? m(msg("Another Agentville engine is already running."))
            : m(
                msg`Another Agentville engine is already running (process ${{ pid: String(refusal.pid) }}).`,
              ),
        detail: m(msg("Quit that one. This engine then starts by itself.")),
      };
    }
    const port = new URL(baseUrl).port || "80";
    const holder = yield* findPortHolder(Number(port));
    const isEngine = yield* engineHasPort(lockFile, Number(port), holder?.pid ?? null).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
    );
    if (isEngine || (silent && !holder)) return null;
    const program =
      holder &&
      (holder.name
        ? m(msg`${{ name: holder.name }} (process ${{ pid: String(holder.pid) }})`)
        : m(msg`process ${{ pid: String(holder.pid) }}`));
    return {
      message: m(msg`Another program has port ${{ port }}, which the Agentville engine needs.`),
      detail: program
        ? m(msg`Quit ${{ program }}. The engine then starts by itself.`)
        : m(msg("Quit that program. The engine then starts by itself.")),
    };
  });

  const showRefusal = Effect.fn("agentville.desktop.showRefusal")(function* (
    refusal: DesktopEngineRefusal,
    silent = false,
  ) {
    if (headless || (yield* Ref.get(desktopState.quitting))) return;
    const explanation = yield* explainRefusal(refusal, silent);
    if (!explanation) return;
    yield* electronDialog
      .showMessageBox({
        type: "warning",
        title: m(msg("Agentville Engine Not Running")),
        ...explanation,
        buttons: [m(msg("OK"))],
      })
      .pipe(Effect.ignore);
  });

  const checkHealthTransition: Effect.Effect<DesktopEngineHealth> = Effect.gen(function* () {
    const { health, refusal } = yield* probe;
    // One missed probe is a launchd restart or a slow reply, so wait for a second one. A reason
    // waits longer: an engine that starts while the old one stops is refused for a moment.
    type Prompt = "restart" | "reason" | "port" | null;
    const prompt = yield* Ref.modify(trackerRef, (current): [Prompt, HealthTrackerState] => {
      if (health === "ok") return [null, NOTHING_WRONG];
      if (health === "refused") {
        const reason = refusal?.reason ?? null;
        const consecutiveRefusals =
          reason === current.refusal ? current.consecutiveRefusals + 1 : 1;
        const prompt =
          reason !== null &&
          consecutiveRefusals >= REFUSALS_BEFORE_PROMPT &&
          !current.told.includes(reason);
        const told = prompt ? [...current.told, reason] : current.told;
        return [
          prompt ? "reason" : null,
          { ...NOTHING_WRONG, refusal: reason, consecutiveRefusals, told },
        ];
      }
      const consecutiveDowns = current.consecutiveDowns + 1;
      const offer = consecutiveDowns >= DOWNS_BEFORE_PROMPT && !current.promptedForOutage;
      // A restart can't help while another program has the port, so then the app says that.
      const downsAfterRestart =
        current.downsAfterRestart === null ? null : current.downsAfterRestart + 1;
      const port =
        downsAfterRestart === REFUSALS_BEFORE_PROMPT && !current.told.includes("port-taken");
      return [
        offer ? "restart" : port ? "port" : null,
        {
          consecutiveDowns,
          promptedForOutage: current.promptedForOutage || offer,
          refusal: null,
          consecutiveRefusals: 0,
          told: port ? [...current.told, "port-taken"] : current.told,
          downsAfterRestart,
        },
      ];
    });
    if (prompt === "restart") yield* offerRestartDialog();
    else if (prompt === "port") yield* showRefusal({ reason: "port-taken" }, true);
    else if (prompt === "reason" && refusal) yield* showRefusal(refusal);
    return health;
  });

  const startHealthMonitor: Effect.Effect<void, never, Scope.Scope> = Effect.gen(function* () {
    if (headless) return;
    yield* Effect.when(
      checkHealthTransition,
      Ref.get(desktopState.quitting).pipe(Effect.map((quitting) => !quitting)),
    ).pipe(Effect.repeat(Schedule.spaced(HEALTH_POLL_INTERVAL)), Effect.forkScoped, Effect.asVoid);
  });

  return AgentvilleDesktopEngine.of({
    baseUrl,
    launchdLabel,
    probe,
    resolveLogPath,
    restartEngine,
    showEngineLog,
    offerRestartDialog,
    checkHealthTransition,
    startHealthMonitor,
  });
});

export const layer = Layer.effect(AgentvilleDesktopEngine, make);
