// oxlint-disable effecttsgo/node-builtin-import -- Probes the server's native SQLite ownership lock and an SSH-launched server's command line.
import * as NodeChildProcess from "node:child_process";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

import { AGENTVILLE_CODE_RUNTIME_RECORD_APP } from "@t3tools/shared/agentvilleCodeIdentity";
import { UPSTREAM_CLI_NAME, UPSTREAM_PRODUCT_NAME } from "@t3tools/shared/agentvilleBrand";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { m } from "../i18n/messages.ts";
import { BACKEND_QUIT_STOP_TIMEOUT } from "./DesktopBackendManager.ts";

// The fields of the server's `server-runtime.json` that identify the owner of a T3 home.
const HomeOwnerRuntimeState = Schema.Struct({
  // Absent from T3 Code's servers and from older builds of ours.
  app: Schema.optional(Schema.String),
  pid: Schema.Int,
  port: Schema.Int,
  serviceManaged: Schema.optional(Schema.Boolean),
  serverVersion: Schema.optional(Schema.String),
});
export type HomeOwner = typeof HomeOwnerRuntimeState.Type;

const isOwnRecord = (owner: HomeOwner) => owner.app === AGENTVILLE_CODE_RUNTIME_RECORD_APP;

const FOREIGN_APP_NAME_LENGTH = 40;

/**
 * The name in another app's record, as text for a message. Somebody else wrote that file, so it may
 * hold anything: line breaks, control and direction characters go, and it is cut. Null without a
 * letter or digit.
 */
const foreignAppName = ({ app = "" }: HomeOwner): string | null => {
  const text = app.replace(/[\p{C}\p{Z}]+/gu, " ").trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  const characters = Array.from(text);
  return characters.length > FOREIGN_APP_NAME_LENGTH
    ? `${characters.slice(0, FOREIGN_APP_NAME_LENGTH).join("").trimEnd()}…`
    : text;
};

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const decodeHomeOwner = Schema.decodeUnknownOption(Schema.fromJsonString(HomeOwnerRuntimeState));

/** Signal 0 only probes existence; EPERM still means alive. */
const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

/**
 * Whether a server holds the T3 home's ownership lock (an exclusive transaction on
 * `server-owner.sqlite`). A read-only read is refused with SQLITE_BUSY only while it is held.
 */
const isHomeOwnershipLocked = Effect.fn("DesktopHomeOwner.isHomeOwnershipLocked")(function* () {
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const lockPath = path.join(stateDir, "server-owner.sqlite");
  return yield* Effect.sync(() => {
    try {
      const db = new NodeSqlite.DatabaseSync(lockPath, { readOnly: true });
      try {
        db.exec("PRAGMA busy_timeout = 0");
        db.prepare("SELECT count(*) FROM sqlite_master").get();
        return false;
      } finally {
        db.close();
      }
    } catch (cause) {
      // Anything but SQLITE_BUSY (a missing file included) leaves the decision to the backend.
      return cause instanceof Error && "errcode" in cause && cause.errcode === 5;
    }
  });
});

// A quitting app's backend holds the lock until it exits, which can outlast the relaunch of an update.
const HOME_OWNERSHIP_RELEASE_GRACE = Duration.sum(BACKEND_QUIT_STOP_TIMEOUT, Duration.seconds(3));
const HOME_OWNERSHIP_RELEASE_POLL_INTERVAL = Duration.millis(250);

/** Whether the ownership lock is free, or frees within the grace a shutting-down server needs. */
export const awaitHomeOwnershipRelease = Effect.fn("DesktopHomeOwner.awaitHomeOwnershipRelease")(
  function* () {
    while (yield* isHomeOwnershipLocked()) {
      yield* Effect.sleep(HOME_OWNERSHIP_RELEASE_POLL_INTERVAL);
    }
    return true;
  },
  Effect.timeoutOrElse({
    duration: HOME_OWNERSHIP_RELEASE_GRACE,
    orElse: () => Effect.succeed(false),
  }),
);

/** The live server recorded as owning the desktop's T3 home. Only call once the ownership lock is known held: a live PID alone may be reused. */
export const readLiveHomeOwner = Effect.fn("DesktopHomeOwner.readLiveHomeOwner")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const raw = yield* fs
    .readFileString(path.join(stateDir, "server-runtime.json"))
    .pipe(Effect.option);
  return Option.flatMap(raw, decodeHomeOwner).pipe(
    Option.filter((owner) => isProcessAlive(owner.pid)),
  );
});

const SSH_LAUNCH_LOCK_WAIT = Duration.seconds(10);
const SSH_LAUNCH_LOCK_HOLD = Duration.minutes(2);

// The SSH launch script in packages/ssh starts exactly this command line.
const isSshLaunchedServe = (pid: number) =>
  Effect.tryPromise({
    try: () => execFile("ps", ["-ww", "-o", "args=", "-p", String(pid)]),
    catch: () => undefined,
  }).pipe(
    Effect.match({
      onFailure: () => false,
      onSuccess: ({ stdout }) => / serve --host 127\.0\.0\.1 --port \d/u.test(stdout),
    }),
  );

/**
 * A server that this app, on another machine, launched over SSH, recorded as `managed` under
 * `<home>/ssh-launch/<key>/`. A newer one may have migrated the database past this app. Upstream
 * launches servers the same way and its folder can be this one, so the record has to name us.
 */
const isYieldingSshServer = Effect.fn("DesktopHomeOwner.isYieldingSshServer")(function* (
  owner: HomeOwner,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir, appVersion } = yield* DesktopEnvironment.DesktopEnvironment;
  if (
    !isOwnRecord(owner) ||
    owner.serviceManaged === true ||
    owner.serverVersion === undefined ||
    compareSemverVersions(owner.serverVersion, appVersion) > 0
  ) {
    return false;
  }
  const launchDir = path.join(baseDir, "ssh-launch");
  const read = (file: string) =>
    fs.readFileString(path.join(launchDir, file)).pipe(
      Effect.map((text) => text.trim()),
      Effect.orElseSucceed(() => ""),
    );
  for (const key of yield* fs.readDirectory(launchDir).pipe(Effect.orElseSucceed(() => []))) {
    if (
      (yield* read(path.join(key, "managed"))) === "managed" &&
      (yield* read(path.join(key, "pid"))) === String(owner.pid)
    ) {
      return yield* isSshLaunchedServe(owner.pid);
    }
  }
  return false;
});

/**
 * Stops a server that another machine's T3 Code app launched over SSH on this home, so this app
 * can own it. That app restarts its server through the launch script, which waits on the launch
 * lock held here until this app's backend owns the home, and then adopts that backend instead.
 */
export const reclaimHomeFromSshServer = Effect.fn("DesktopHomeOwner.reclaimHomeFromSshServer")(
  function* () {
    if (!(yield* isHomeOwnershipLocked())) return false;
    const owner = yield* readLiveHomeOwner();
    if (Option.isNone(owner) || !(yield* isYieldingSshServer(owner.value))) return false;

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* DesktopEnvironment.DesktopEnvironment;
    const lockPath = path.join(baseDir, "ssh-launch", ".launch.lock");
    const lockContents = `${process.pid}\n`;
    const takeLock = fs.writeFileString(lockPath, lockContents, { flag: "wx" }).pipe(
      // oxlint-disable-next-line t3code/no-unbounded-retry -- lock wait while another launch holds the lock; the SSH_LAUNCH_LOCK_WAIT timeout where takeLock runs ends it
      Effect.retry(Schedule.spaced("250 millis")),
    );
    const releaseLock = fs.readFileString(lockPath).pipe(
      Effect.flatMap((contents) => (contents === lockContents ? fs.remove(lockPath) : Effect.void)),
      Effect.ignore,
    );
    const locked = yield* takeLock.pipe(
      Effect.timeoutOption(SSH_LAUNCH_LOCK_WAIT),
      Effect.map(Option.isSome),
    );
    if (!locked) return false;
    yield* Effect.addFinalizer(() => releaseLock);
    // A launch that held the lock may have replaced that server.
    if (Option.getOrUndefined(yield* readLiveHomeOwner())?.pid !== owner.value.pid) {
      yield* releaseLock;
      return false;
    }

    yield* Effect.logInfo("stopping a server launched over SSH to use this T3 home", owner.value);
    yield* Effect.try({
      try: () => process.kill(owner.value.pid, "SIGTERM"),
      catch: () => undefined,
    }).pipe(Effect.ignore);
    if (!(yield* awaitHomeOwnershipRelease())) {
      yield* releaseLock;
      return false;
    }
    yield* Effect.gen(function* () {
      while (!(yield* isHomeOwnershipLocked())) {
        yield* Effect.sleep(HOME_OWNERSHIP_RELEASE_POLL_INTERVAL);
      }
    }).pipe(
      Effect.timeoutOption(SSH_LAUNCH_LOCK_HOLD),
      Effect.ensuring(releaseLock),
      Effect.forkScoped,
    );
    return true;
  },
);

/**
 * Whether this app can own its T3 home: the lock frees within the release grace, or its owner is
 * reclaimable from SSH. Reclaim is retried because an SSH server may record itself while we wait.
 */
export const awaitHomeAvailable = Effect.fn("DesktopHomeOwner.awaitHomeAvailable")(function* () {
  const deadline =
    (yield* Clock.currentTimeMillis) + Duration.toMillis(HOME_OWNERSHIP_RELEASE_GRACE);
  while (yield* isHomeOwnershipLocked()) {
    if (yield* reclaimHomeFromSshServer()) return true;
    if ((yield* Clock.currentTimeMillis) >= deadline) return false;
    yield* Effect.sleep(HOME_OWNERSHIP_RELEASE_POLL_INTERVAL);
  }
  return true;
});

/**
 * For a home whose owner is unknown. `baseDir` is the T3 home itself (not its `userdata`), or null
 * when the backend's home is not known here, as for a WSL distro without an absolute AGENTVILLE_CODE_HOME.
 */
export const unknownHomeOwnerMessage = (baseDir: string | null): string =>
  baseDir === null
    ? m(
        msg(
          "Another T3 Code server, such as the background service, is using this data directory, or an older background service is set up for it. Stop that server. To remove the service, run `avcode service uninstall`, and pass `--base-dir` with the service's T3 home. Then reopen T3 Code. You can also set a separate AGENTVILLE_CODE_HOME and pair with the running server.",
        ),
      )
    : m(
        msg`Another T3 Code server, such as the background service, is using this data directory, or an older background service is set up for it. Stop that server. To remove the service, run \`${{ command: `avcode service uninstall --base-dir "${baseDir}"` }}\`. Then reopen T3 Code. You can also set a separate AGENTVILLE_CODE_HOME and pair with the running server.`,
      );

/**
 * What the server says when upstream's background service serves this home. Only the server can tell,
 * and the messages below would send people to `avcode service uninstall`, which leaves that one.
 */
export const upstreamServiceRefusal = (output: string): string | undefined =>
  /\bT3CodeBootServiceError: (.+)/u.exec(output)?.[1]?.trim();

/**
 * Whether the server has to say who holds the home. It can read which background services are
 * installed, and exits with the reason. The record names only our own servers.
 */
export const needsServerRefusal = Option.match({
  onNone: () => true,
  onSome: (owner: HomeOwner) => owner.serviceManaged === true && !isOwnRecord(owner),
});

/** `baseDir` is the T3 home itself, not its `userdata` state directory. */
export const homeOwnedMessage = (owner: Option.Option<HomeOwner>, baseDir: string): string => {
  const uninstallCommand = `avcode service uninstall --base-dir "${baseDir}"`;
  return Option.match(owner, {
    onNone: () => unknownHomeOwnerMessage(baseDir),
    onSome: (owner) => {
      const variables = {
        pid: String(owner.pid),
        port: String(owner.port),
        version: owner.serverVersion ?? "",
      };
      const foreignApp = isOwnRecord(owner) ? null : foreignAppName(owner);
      if (foreignApp !== null) {
        return owner.serviceManaged
          ? m(
              msg`The background service of an app named "${{ app: foreignApp }}" is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). Stop it with that app's own command, and reopen T3 Code. To keep both apps, set AGENTVILLE_CODE_HOME to another folder for this one.`,
            )
          : m(
              msg`An app named "${{ app: foreignApp }}" is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). This app doesn't stop it. If an app on another machine started it over SSH, remove or disconnect that SSH environment there. Then quit the app or stop the server it belongs to, and reopen T3 Code. To keep both apps, set AGENTVILLE_CODE_HOME to another folder for this one.`,
            );
      }
      if (owner.serviceManaged && !isOwnRecord(owner)) {
        const upstreamCommand = `${UPSTREAM_CLI_NAME} service uninstall --base-dir "${baseDir}"`;
        return m(
          msg`${{ upstream: UPSTREAM_PRODUCT_NAME }}'s background service, or one from an older build of T3 Code, is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). Stop it with the command of the app it belongs to, \`${{ upstreamCommand }}\` or \`${{ command: uninstallCommand }}\`, and reopen T3 Code. To keep both apps, set AGENTVILLE_CODE_HOME to another folder for this one.`,
        );
      }
      if (owner.serviceManaged) {
        return owner.serverVersion
          ? m(
              msg`The T3 Code background service is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}, version ${{ version: variables.version }}). Stop it with \`${{ command: uninstallCommand }}\` and reopen T3 Code. You can also set a separate AGENTVILLE_CODE_HOME and pair with the running server.`,
            )
          : m(
              msg`The T3 Code background service is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). Stop it with \`${{ command: uninstallCommand }}\` and reopen T3 Code. You can also set a separate AGENTVILLE_CODE_HOME and pair with the running server.`,
            );
      }
      if (!isOwnRecord(owner)) {
        return m(
          msg`${{ upstream: UPSTREAM_PRODUCT_NAME }}, or an older build of T3 Code, is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). This app doesn't stop it. If an app on another machine started it over SSH, remove or disconnect that SSH environment there. Then quit the app or stop the server it belongs to, and reopen T3 Code. To keep both apps, set AGENTVILLE_CODE_HOME to another folder for this one.`,
        );
      }
      return owner.serverVersion
        ? m(
            msg`Another T3 Code server (for example \`avcode serve\`, or one started over SSH) is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}, version ${{ version: variables.version }}). If a T3 Code app on another machine started it over SSH, that app restarts it: remove or disconnect that SSH environment there, or quit that app. Then stop the server, and reopen T3 Code. You can also set a separate AGENTVILLE_CODE_HOME and pair with the running server.`,
          )
        : m(
            msg`Another T3 Code server (for example \`avcode serve\`, or one started over SSH) is using this T3 home (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). If a T3 Code app on another machine started it over SSH, that app restarts it: remove or disconnect that SSH environment there, or quit that app. Then stop the server, and reopen T3 Code. You can also set a separate AGENTVILLE_CODE_HOME and pair with the running server.`,
          );
    },
  });
};
