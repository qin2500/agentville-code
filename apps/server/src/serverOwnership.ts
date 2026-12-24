// oxlint-disable effecttsgo/node-builtin-import -- The ownership lock is a native SQLite handle held for the server's lifetime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { SERVER_EXIT_CODE_STATE_DIR_OWNED } from "@t3tools/contracts";
import {
  T3_CODE_BOOT_SERVICE_NAME,
  T3_CODE_LAUNCHD_SERVICE_LABEL,
} from "@t3tools/shared/agentvilleCodeIdentity";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";

import {
  BOOT_SERVICE_LAUNCHD_LABEL,
  BOOT_SERVICE_PLIST_FILE,
  BOOT_SERVICE_UNIT_FILE,
  bootServiceBaseDirOf,
  bootServiceUnitPaths,
} from "./cloud/bootService.ts";
import { ServiceLauncherHostProcess } from "./cloud/serviceLauncherClient.ts";
import {
  SERVICE_LAUNCHER_CONTEXT_ENV,
  SERVICE_RESTART_PENDING_FILE,
  SERVICE_STATE_FILE,
  compareExactServiceVersions,
  serviceStateActiveVersion,
  serviceStateHasPendingUpdate,
} from "./cloud/serviceProtocol.ts";
import {
  legacyOwnerStartedBeforeRecord,
  legacyOwnerStartTimeCommand,
} from "./legacyServerOwner.ts";
import * as ProcessRunner from "./processRunner.ts";
import { lockOwnerMachine } from "./serverOwnerMachine.ts";
import {
  clearPersistedServerRuntimeState,
  isProcessAlive,
  persistServerRuntimeState,
  readPersistedServerRuntimeState,
  type PersistedServerRuntimeState,
} from "./serverRuntimeState.ts";

export class ServerAlreadyRunningError extends Schema.TaggedError<ServerAlreadyRunningError>()(
  "ServerAlreadyRunningError",
  { stateDir: Schema.String },
) {
  // Distinct exit codes let supervisors stop restarting an already-owned server.
  override readonly [Runtime.errorExitCode] = SERVER_EXIT_CODE_STATE_DIR_OWNED;

  override get message(): string {
    return `A T3 Code server already owns ${this.stateDir}. Stop that server, or use a separate T3 home and pair with it, then retry. No server was stopped. server-owner.sqlite is the ownership lock; do not delete it while a server is running.`;
  }
}

export class OlderBootServiceError extends Schema.TaggedError<OlderBootServiceError>()(
  "OlderBootServiceError",
  { baseDir: Schema.String },
) {
  override readonly [Runtime.errorExitCode] = SERVER_EXIT_CODE_STATE_DIR_OWNED;

  override get message(): string {
    return `A T3 Code background service set up for ${this.baseDir} may still run a release without the ownership lock. On that machine, try \`avcode update\` and let it restart (or run \`avcode service restart\` if the update is already installed). If the older launcher cannot update, run \`avcode service uninstall\`, then reinstall with \`avcode service install\` from a current CLI. You can also leave the service uninstalled. Pass \`--base-dir ${this.baseDir}\` to each command, and use \`git pull\` if \`avcode\` is not installed or is outdated. Then retry. No server was stopped.`;
  }
}

export class BootServiceUpdatingError extends Schema.TaggedError<BootServiceUpdatingError>()(
  "BootServiceUpdatingError",
  { baseDir: Schema.String },
) {
  override readonly [Runtime.errorExitCode] = SERVER_EXIT_CODE_STATE_DIR_OWNED;

  override get message(): string {
    return `The T3 Code background service for ${this.baseDir} is updating. Wait for the update to finish or roll back, then retry.`;
  }
}

/** `AGENTVILLE_CODE_HOME` and `--base-dir` can point at the data of a T3 Code installed beside this app. */
export class T3CodeBootServiceError extends Schema.TaggedError<T3CodeBootServiceError>()(
  "T3CodeBootServiceError",
  { baseDir: Schema.String, unitPath: Schema.String, stopCommand: Schema.String },
) {
  override readonly [Runtime.errorExitCode] = SERVER_EXIT_CODE_STATE_DIR_OWNED;

  override get message(): string {
    return `T3 Code's background service is set up for ${this.baseDir}, and two servers on one data directory can lose threads. To keep both apps, start Agentville Code without AGENTVILLE_CODE_HOME and \`--base-dir\`, or with a different directory. To use this directory here, first run \`t3 service uninstall --base-dir "${this.baseDir}"\`. If \`t3\` is no longer installed, run \`${this.stopCommand}\` and delete "${this.unitPath}". No server was stopped.`;
  }
}

export class ServerOwnershipError extends Schema.TaggedError<ServerOwnershipError>()(
  "ServerOwnershipError",
  { stateDir: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not acquire server ownership of ${this.stateDir}.`;
  }
}

const isSqliteBusy = (cause: unknown) =>
  cause instanceof Error &&
  (("errcode" in cause && cause.errcode === 5) ||
    ("code" in cause && cause.code === "SQLITE_BUSY"));

// Pre-lock servers publish only runtime state; require start-time proof of PID reuse before treating it as stale.
const legacyOwnerIsLive = Effect.fn("legacyOwnerIsLive")(function* (
  state: PersistedServerRuntimeState,
) {
  if (!isProcessAlive(state.pid)) return false;
  const recordedAt = Date.parse(state.startedAt);
  if (!Number.isFinite(recordedAt)) return true;
  const platform = yield* HostProcess.Platform;
  const runner = yield* ProcessRunner.ProcessRunner;
  const result = yield* runner
    .run({
      ...legacyOwnerStartTimeCommand(state.pid, platform, yield* HostProcess.Environment),
      timeout: Duration.seconds(2),
      maxOutputBytes: 16_384,
    })
    .pipe(Effect.option);
  return legacyOwnerStartedBeforeRecord(
    Option.isSome(result) && result.value.code === 0 ? result.value.stdout : undefined,
    recordedAt,
    platform,
  );
});

interface BootServiceNames {
  readonly ownApp: boolean;
  readonly plistFile: string;
  readonly launchdLabel: string;
  readonly unitFile: string;
}

const OWN_BOOT_SERVICE: BootServiceNames = {
  ownApp: true,
  plistFile: BOOT_SERVICE_PLIST_FILE,
  launchdLabel: BOOT_SERVICE_LAUNCHD_LABEL,
  unitFile: BOOT_SERVICE_UNIT_FILE,
};
const T3_CODE_BOOT_SERVICE: BootServiceNames = {
  ownApp: false,
  plistFile: `${T3_CODE_LAUNCHD_SERVICE_LABEL}.plist`,
  launchdLabel: T3_CODE_LAUNCHD_SERVICE_LABEL,
  unitFile: `${T3_CODE_BOOT_SERVICE_NAME}.service`,
};

interface InstalledBootService {
  readonly ownApp: boolean;
  readonly baseDir: string;
  readonly unitPath: string;
  readonly stopCommand: string;
  readonly loaded: boolean;
}

// An unavailable manager allows startup beside this app's own service, whose servers take the
// ownership lock. T3 Code's counts as running unless its manager says that it is off.
const bootServiceForStateDir = Effect.fn("bootServiceForStateDir")(
  function* (stateDir: string, names: BootServiceNames) {
    const env = yield* HostProcess.Environment;
    if (
      names.ownApp &&
      (yield* ServiceLauncherHostProcess).connected &&
      env[SERVICE_LAUNCHER_CONTEXT_ENV] !== undefined
    ) {
      return undefined;
    }
    const platform = yield* HostProcess.Platform;
    const uid = yield* HostProcess.UserId;
    if (platform !== "linux" && (platform !== "darwin" || uid === undefined)) return undefined;

    const fs = yield* FileSystem.FileSystem;
    const runner = yield* ProcessRunner.ProcessRunner;
    // An SSH session without a login shell may not have the user bus in its environment.
    const userManagerEnv =
      platform === "linux" &&
      !env.XDG_RUNTIME_DIR &&
      uid !== undefined &&
      !(uid === 0 && env.SUDO_USER)
        ? { XDG_RUNTIME_DIR: `/run/user/${uid}` }
        : undefined;
    const servesStateDir = Effect.fnUntraced(
      function* (unitPath: string) {
        const baseDir = bootServiceBaseDirOf(yield* fs.readFileString(unitPath));
        if (baseDir === undefined) return undefined;
        const serviceDir = NodePath.join(baseDir, "userdata");
        return serviceDir === stateDir ||
          (yield* fs.realPath(serviceDir)) === (yield* fs.realPath(stateDir))
          ? { baseDir, unitPath }
          : undefined;
      },
      Effect.orElseSucceed(() => undefined),
    );
    let unit: { readonly baseDir: string; readonly unitPath: string } | undefined;
    for (const unitPath of yield* bootServiceUnitPaths(names, userManagerEnv)) {
      unit ??= yield* servesStateDir(unitPath);
    }
    if (unit === undefined) return undefined;
    const { baseDir, unitPath } = unit;
    if (
      names.ownApp &&
      !(yield* fs.exists(NodePath.join(baseDir, "runtime", SERVICE_STATE_FILE)))
    ) {
      return undefined;
    }
    const run = (command: string, args: ReadonlyArray<string>) =>
      runner
        .run({
          command,
          args,
          env: userManagerEnv,
          timeout: Duration.seconds(5),
          maxOutputBytes: 65_536,
        })
        .pipe(
          Effect.catch((error) =>
            names.ownApp ? Effect.fail(error) : Effect.succeed({ code: undefined, stdout: "" }),
          ),
        );
    let loaded: boolean;
    if (platform === "darwin") {
      loaded = (yield* run("launchctl", ["print", `gui/${uid}/${names.launchdLabel}`])).code === 0;
      if (!loaded) {
        const disabled = yield* run("launchctl", ["print-disabled", `gui/${uid}`]);
        // Older macOS versions print `true` instead of `disabled`.
        if (
          (names.ownApp && disabled.code !== 0) ||
          disabled.stdout.includes(`"${names.launchdLabel}" => disabled`) ||
          disabled.stdout.includes(`"${names.launchdLabel}" => true`)
        )
          return undefined;
      }
    } else {
      const active = yield* run("systemctl", ["--user", "is-active", names.unitFile]);
      // A restarting unit is activating. A stopping launcher can still be finishing its backup.
      loaded =
        active.code === 0 ||
        (active.code === 3 && ["activating", "deactivating"].includes(active.stdout.trim()));
      if (!loaded) {
        const enabled = yield* run("systemctl", ["--user", "is-enabled", names.unitFile]);
        const setting = enabled.stdout.trim();
        // An unreachable user manager prints nothing.
        const off = names.ownApp
          ? enabled.code !== 0 || setting !== "enabled"
          : setting !== "" && !setting.startsWith("enabled");
        if (off) return undefined;
      }
    }
    const stopCommand =
      platform === "darwin"
        ? `launchctl bootout gui/${uid}/${names.launchdLabel}`
        : `systemctl --user disable --now ${names.unitFile}`;
    return { ownApp: names.ownApp, baseDir, unitPath, stopCommand, loaded };
  },
  Effect.orElseSucceed(() => undefined),
);

const bootServicesForStateDir = Effect.fn("bootServicesForStateDir")(function* (stateDir: string) {
  const services = yield* Effect.forEach([OWN_BOOT_SERVICE, T3_CODE_BOOT_SERVICE], (names) =>
    bootServiceForStateDir(stateDir, names),
  );
  return services.filter((service) => service !== undefined);
});

const checkBootService = Effect.fn("checkBootService")(
  function* ({ ownApp, baseDir, unitPath, stopCommand, loaded }: InstalledBootService) {
    // Whatever its release: it starts again by itself, and an older one takes no ownership lock.
    if (!ownApp) return yield* new T3CodeBootServiceError({ baseDir, unitPath, stopCommand });
    const fs = yield* FileSystem.FileSystem;
    const runtimeDir = NodePath.join(baseDir, "runtime");
    const state = yield* fs.readFileString(NodePath.join(runtimeDir, SERVICE_STATE_FILE));
    const version = serviceStateActiveVersion(state);
    if (version === undefined) return;
    // Even a protocol-4 launcher can crash before discarding its backup after exit 78.
    // A failed retry would restore that backup over writes made between children.
    if (loaded && serviceStateHasPendingUpdate(state)) {
      return yield* new BootServiceUpdatingError({ baseDir });
    }
    // A deferred update names the staged runtime, so the loaded service may still predate
    // the ownership lock. Only stable 0.1.0 and later are known to support it.
    if (
      compareExactServiceVersions(version, "0.1.0") < 0 ||
      (loaded && (yield* fs.exists(NodePath.join(runtimeDir, SERVICE_RESTART_PENDING_FILE))))
    ) {
      return yield* new OlderBootServiceError({ baseDir });
    }
  },
  Effect.catchTags({ PlatformError: () => Effect.void }),
);

const ownershipLockPath = (stateDir: string) => NodePath.join(stateDir, "server-owner.sqlite");

/**
 * The lock is an exclusive transaction on `server-owner.sqlite`, which never
 * holds data and must never be unlinked: the OS releases it when the process
 * exits, even on SIGKILL, so a crashed owner never blocks the next start.
 */
const openOwnershipLock = (stateDir: string) =>
  Effect.try({
    try: () => {
      const lockPath = ownershipLockPath(stateDir);
      NodeFS.mkdirSync(stateDir, { recursive: true });
      let before = NodeFS.statSync(lockPath, { bigint: true, throwIfNoEntry: false });
      if (before === undefined) {
        NodeFS.closeSync(NodeFS.openSync(lockPath, "a", 0o644));
        before = NodeFS.statSync(lockPath, { bigint: true });
      }
      const db = new NodeSqlite.DatabaseSync(lockPath);
      try {
        // An idle service launcher probes this lock for a moment; wait out that probe.
        db.exec("PRAGMA busy_timeout = 250; BEGIN EXCLUSIVE;");
        const identity = NodeFS.statSync(lockPath, { bigint: true });
        return {
          db,
          identity,
          replacedDuringAcquire: before.dev !== identity.dev || before.ino !== identity.ino,
        };
      } catch (cause) {
        db.close();
        throw cause;
      }
    },
    catch: (cause) =>
      isSqliteBusy(cause)
        ? new ServerAlreadyRunningError({ stateDir })
        : new ServerOwnershipError({ stateDir, cause }),
  });

/** Whether a running server holds the ownership lock. Read-only, so it never creates the lock file. */
export const isServerOwnershipHeld = (statePath: string): boolean => {
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    db = new NodeSqlite.DatabaseSync(ownershipLockPath(NodePath.dirname(statePath)), {
      readOnly: true,
      timeout: 0,
    });
    db.prepare("SELECT 1 FROM sqlite_schema").get();
    return false;
  } catch (cause) {
    return isSqliteBusy(cause);
  } finally {
    db?.close();
  }
};

/** Whether a server other than the one on `stateDir` runs on `baseDir`; mirrors the state directories `deriveServerPaths` picks. */
export const isOtherServerOnBaseDir = (baseDir: string, stateDir: string): boolean =>
  ["userdata", "dev"].some((name) => {
    const candidate = NodePath.resolve(baseDir, name);
    return (
      candidate !== NodePath.resolve(stateDir) &&
      isServerOwnershipHeld(NodePath.join(candidate, "server-runtime.json"))
    );
  });

/**
 * Fails for a home that T3 Code's background service serves, for a command that changes the
 * database without `acquireServerOwnership`: that service's older servers hold no lock.
 */
export const refuseT3CodeServiceHome = Effect.fn("refuseT3CodeServiceHome")(function* (
  statePath: string,
) {
  const service = yield* bootServiceForStateDir(NodePath.dirname(statePath), T3_CODE_BOOT_SERVICE);
  if (service !== undefined) yield* checkBootService(service);
}, Effect.provide(ProcessRunner.layer));

/** Hold only the ownership lock until the scope closes, without claiming the runtime state. */
export const holdServerOwnershipLock = Effect.fn("holdServerOwnershipLock")(function* (
  statePath: string,
) {
  yield* Effect.acquireRelease(openOwnershipLock(NodePath.dirname(statePath)), ({ db }) =>
    Effect.sync(() => db.close()),
  );
});

/** Name this machine as the owner's until the scope closes. Only a server does: a command holds the home briefly. */
export const claimServerOwnerMachine = Effect.fn("claimServerOwnerMachine")(function* (
  statePath: string,
) {
  const hostname = yield* HostProcess.Hostname;
  yield* Effect.acquireRelease(
    Effect.sync(() => lockOwnerMachine(NodePath.dirname(statePath), hostname)),
    (lock) => Effect.sync(() => lock?.close()),
  );
});

/** Hold an exclusive lock on the state directory until the scope closes. */
export const acquireServerOwnership = Effect.fn("acquireServerOwnership")(function* (
  statePath: string,
) {
  const stateDir = NodePath.dirname(statePath);
  const random = yield* SecureRandom.SecureRandom;
  const ownerId = yield* random
    .uuidV4()
    .pipe(Effect.mapError((cause) => new ServerOwnershipError({ stateDir, cause })));
  const lockPath = ownershipLockPath(stateDir);
  // A slow service-manager probe under the lock can make the launcher's own trial exit 78.
  const services = yield* bootServicesForStateDir(stateDir);
  yield* Effect.forEach(services, checkBootService, { discard: true });
  const lock = yield* Effect.acquireRelease(openOwnershipLock(stateDir), ({ db }) =>
    readPersistedServerRuntimeState(statePath).pipe(
      Effect.flatMap((state) =>
        Option.isSome(state) && state.value.ownerId === ownerId
          ? clearPersistedServerRuntimeState(statePath)
          : Effect.void,
      ),
      Effect.ignore({ log: true }),
      Effect.ensuring(Effect.sync(() => db.close())),
    ),
  );

  const previous = yield* readPersistedServerRuntimeState(statePath).pipe(
    Effect.orElseSucceed(() => Option.none<PersistedServerRuntimeState>()),
  );
  if (
    Option.isSome(previous) &&
    previous.value.ownerId === undefined &&
    (yield* legacyOwnerIsLive(previous.value))
  ) {
    return yield* new ServerAlreadyRunningError({ stateDir });
  }
  // Recheck under the lock. A launcher can mark an update pending while we wait for its child.
  yield* Effect.forEach(services, checkBootService, { discard: true });
  // A crashed server's record, whose PID another process can have by now, is not this server's.
  yield* clearPersistedServerRuntimeState(statePath);

  yield* Effect.gen(function* () {
    let lost = lock.replacedDuringAcquire;
    let statWarningLogged = false;
    while (!lost) {
      yield* Effect.sleep("5 seconds");
      // Closing another descriptor for this inode releases SQLite's POSIX locks. Stat by path only.
      // Off the event loop: a synchronous stat freezes the server until the volume answers.
      const current = yield* Effect.promise(() =>
        NodeFS.promises.stat(lockPath, { bigint: true }).catch((cause: unknown) => {
          const code = cause instanceof Error && "code" in cause ? String(cause.code) : "unknown";
          // ENOTDIR: a file replaced the state directory, so the lock is gone too.
          return code === "ENOENT" || code === "ENOTDIR" ? undefined : code;
        }),
      );
      if (typeof current === "string") {
        if (!statWarningLogged) {
          yield* Effect.logWarning(
            `Cannot check server ownership lock at ${lockPath} (${current}).`,
          );
          statWarningLogged = true;
        }
        continue;
      }
      statWarningLogged = false;
      lost =
        current === undefined ||
        current.dev !== lock.identity.dev ||
        current.ino !== lock.identity.ino;
    }
    yield* Effect.logError(
      `Server ownership lock at ${lockPath} was deleted or replaced. Another server may now share this T3 home. Stop any other server using this home, then restart this server. Do not delete server-owner.sqlite while a server is running.`,
    );
  }).pipe(Effect.forkScoped);

  return {
    publish: (state: PersistedServerRuntimeState) =>
      persistServerRuntimeState({ path: statePath, state: { ...state, ownerId } }),
  };
});
