/**
 * Idle auto-reload controller for new frontend builds (parity I11).
 * Reloads only when idle >= 20 s with no drafts, dialog, or open terminal (10 min cooldown).
 */

export const DEFAULT_IDLE_RELOAD_MS = 20_000;
export const DEFAULT_TERMINAL_COOLDOWN_MS = 10 * 60_000;

const ENTRY_SCRIPT_BUILD_PATTERN = /assets\/(index-[\w-]+\.js)/;

/** Extracts the hashed Vite entry bundle name from `index.html` or a script `src`, or `null`. */
export function extractPageBuildId(htmlOrSrc: string): string | null {
  return ENTRY_SCRIPT_BUILD_PATTERN.exec(htmlOrSrc)?.[1] ?? null;
}

export interface IdleReloadSnapshot {
  readonly lastUserActivityAt: number;
  readonly typing: boolean;
  readonly hasDrafts: boolean;
  readonly hasOpenDialog: boolean;
  readonly hasOpenTerminal: boolean;
}

export type IdleReloadOutcome =
  | "unchanged"
  | "reloaded"
  | "deferred-terminal"
  | "deferred-cooldown"
  | "waiting-busy";

export interface IdleReloadControllerOptions {
  readonly initialBuildId: string | null;
  readonly idleThresholdMs?: number;
  readonly terminalCooldownMs?: number;
  readonly now?: () => number;
  readonly getSnapshot: () => IdleReloadSnapshot;
  readonly onReload: (nextBuildId: string) => void;
  readonly onTerminalDeferred?: (nextBuildId: string) => void;
}

export interface IdleReloadController {
  readonly initialBuildId: string | null;
  readonly pendingBuildId: () => string | null;
  /** Report a newly observed build id. Returns the immediate evaluation outcome. */
  readonly observeBuild: (observedBuildId: string | null) => IdleReloadOutcome;
  /** Re-evaluate whether a pending build can reload right now. */
  readonly evaluate: () => IdleReloadOutcome;
}

export function createIdleReloadController(
  options: IdleReloadControllerOptions,
): IdleReloadController {
  const idleThresholdMs = options.idleThresholdMs ?? DEFAULT_IDLE_RELOAD_MS;
  const terminalCooldownMs = options.terminalCooldownMs ?? DEFAULT_TERMINAL_COOLDOWN_MS;
  const now = options.now ?? Date.now;

  let pendingBuild: string | null = null;
  let terminalCooldownUntil = 0;

  const evaluate = (): IdleReloadOutcome => {
    if (pendingBuild === null) return "unchanged";

    const currentTime = now();
    const snapshot = options.getSnapshot();

    if (snapshot.hasOpenTerminal) {
      if (currentTime < terminalCooldownUntil) {
        return "deferred-cooldown";
      }
      terminalCooldownUntil = currentTime + terminalCooldownMs;
      options.onTerminalDeferred?.(pendingBuild);
      return "deferred-terminal";
    }

    const idleForMs = currentTime - snapshot.lastUserActivityAt;
    if (
      idleForMs < idleThresholdMs ||
      snapshot.typing ||
      snapshot.hasDrafts ||
      snapshot.hasOpenDialog
    ) {
      return "waiting-busy";
    }

    const nextBuild = pendingBuild;
    pendingBuild = null;
    options.onReload(nextBuild);
    return "reloaded";
  };

  const observeBuild = (observedBuildId: string | null): IdleReloadOutcome => {
    if (
      options.initialBuildId === null ||
      observedBuildId === null ||
      observedBuildId === options.initialBuildId
    ) {
      return "unchanged";
    }
    pendingBuild = observedBuildId;
    return evaluate();
  };

  return {
    initialBuildId: options.initialBuildId,
    pendingBuildId: () => pendingBuild,
    observeBuild,
    evaluate,
  };
}
