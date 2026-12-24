/** Which program listens on a port of this computer, asked with lsof (macOS, Linux). */

export interface PortHolder {
  readonly name: string | null;
  readonly pid: number;
}

/**
 * Goes through a shell for its limit: macOS lsof closes every descriptor up to it, and Node raises
 * it to the hard limit, which children inherit.
 */
export const lsofPortHolderCommand = (port: number) => ({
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
});

/** `lsof -F pc` prints a process as `p<pid>`, then `c<name>`. Null when it found none. */
export const parseLsofPortHolder = (output: string): PortHolder | null => {
  const [, pid, name] = /^p(\d+)\nc(.*)$/mu.exec(output) ?? [];
  return pid === undefined ? null : { pid: Number(pid), name: name!.trim() || null };
};
