/** Which program listens on a port of this computer. It only asks; it never signals anything. */
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProcessRunner from "../processRunner.ts";
import { readWindowsProcessNamesNative } from "./windowsProcessNames.ts";
import { queryWindowsTcpListeners } from "./windowsTcpListeners.ts";

export interface PortHolder {
  readonly name: string | null;
  readonly pid: number;
}

export class PortHolders extends Context.Service<
  PortHolders,
  {
    /** Null when nothing listens there, or when the system doesn't tell this user who does. */
    readonly find: (port: number) => Effect.Effect<PortHolder | null>;
  }
>()("t3/process/portHolder/PortHolders") {}

/** `lsof -F pc` prints a process as `p<pid>`, then `c<name>`. */
const parseLsof = (output: string): PortHolder | null => {
  const [, pid, name] = /^p(\d+)\nc(.*)$/mu.exec(output) ?? [];
  return pid === undefined ? null : { pid: Number(pid), name: name!.trim() || null };
};

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;

  const findUnix = (port: number) =>
    runner
      .run({
        // The limit is why PortScanner.ts goes through a shell too: macOS lsof closes every
        // descriptor up to it.
        command: "/bin/sh",
        args: [
          "-c",
          'ulimit -n 256 2>/dev/null; exec lsof "$@"',
          "lsof",
          "-nP",
          "-w",
          `-iTCP:${port}`,
          "-sTCP:LISTEN",
          "-F",
          "pc",
        ],
        timeout: "5 seconds",
        maxOutputBytes: 64 * 1024,
      })
      .pipe(Effect.map(({ stdout }) => parseLsof(stdout)));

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
    find: Effect.fn("PortHolders.find")((port) =>
      (platform === "win32" ? findWindows(port) : findUnix(port)).pipe(
        Effect.orElseSucceed(() => null),
      ),
    ),
  });
});

export const layer = Layer.effect(PortHolders, make).pipe(Layer.provide(ProcessRunner.layer));
