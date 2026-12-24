/** Which program listens on a port of this computer, asked with lsof (macOS, Linux). */

export interface PortHolder {
  readonly name: string | null;
  readonly pid: number;
}

/**
 * By its full path and without a shell. `-F pc` asks for the process id and the program's name only:
 * a command line can hold keys.
 */
export const lsofPortHolderCommand = (platform: NodeJS.Platform, port: number) => ({
  command: platform === "darwin" ? "/usr/sbin/lsof" : "/usr/bin/lsof",
  args: ["-nP", "-w", `-iTCP:${port}`, "-sTCP:LISTEN", "-F", "pc"],
});

/**
 * `lsof -F pc` prints a process as `p<pid>`, then `c<name>`. Null when it found none. On Linux the
 * name is that of its main thread, which Node calls `node-MainThread`.
 */
export const parseLsofPortHolder = (output: string): PortHolder | null => {
  const [, pid, name] = /^p(\d+)\nc(.*?)(?:-MainThread)?$/mu.exec(output) ?? [];
  return pid === undefined ? null : { pid: Number(pid), name: name!.trim() || null };
};
