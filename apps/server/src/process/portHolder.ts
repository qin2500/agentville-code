/** Which program listens on a port of this computer. It only asks; it never signals anything. */
import { engineHasPort, engineLockFile } from "@t3tools/shared/agentvilleEngineLock";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  lsofPortHolderCommand,
  parseLsofPortHolder,
  type PortHolder,
} from "@t3tools/shared/portHolder";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import { readWindowsProcessNamesNative } from "./windowsProcessNames.ts";
import { queryWindowsTcpListeners } from "./windowsTcpListeners.ts";

export class PortHolders extends Context.Service<
  PortHolders,
  {
    /** Null when nothing listens there, or when the system doesn't tell this user who does. */
    readonly find: (port: number) => Effect.Effect<PortHolder | null>;
    /** Whether that is the Agentville engine itself, by its lock. */
    readonly isEngine: (port: number, holder: PortHolder | null) => Effect.Effect<boolean>;
  }
>()("t3/process/portHolder/PortHolders") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lockFile = engineLockFile(env, yield* HostProcess.HomeDirectory, path.join);

  const findUnix = (port: number) =>
    runner
      .run({
        ...lsofPortHolderCommand(platform, port),
        timeout: "5 seconds",
        maxOutputBytes: 64 * 1024,
      })
      .pipe(Effect.map(({ stdout }) => parseLsofPortHolder(stdout)));

  const findWindows = Effect.fnUntraced(function* (port: number) {
    const listeners = yield* queryWindowsTcpListeners(
      runner,
      windowsSystem32Path(env, "netstat.exe"),
    );
    const pid = listeners?.find((listener) => listener.port === port)?.pid;
    if (!pid) return null;
    const names = yield* readWindowsProcessNamesNative([pid]);
    return { pid, name: names.get(pid) ?? null };
  });

  return PortHolders.of({
    isEngine: Effect.fn("PortHolders.isEngine")((port, holder) =>
      engineHasPort(lockFile, port, holder?.pid ?? null).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
      ),
    ),
    find: Effect.fn("PortHolders.find")((port) =>
      (platform === "win32" ? findWindows(port) : findUnix(port)).pipe(
        Effect.orElseSucceed(() => null),
      ),
    ),
  });
});

export const layer = Layer.effect(PortHolders, make).pipe(Layer.provide(ProcessRunner.layer));
