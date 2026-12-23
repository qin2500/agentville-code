declare module "*upstream/web/src/plan-sync.js" {
  type Options = { ls: Storage; fetch: typeof fetch; tab: unknown };
  export function hydratePlan(options: Omit<Options, "tab">): Promise<{ tab: unknown }>;
  export function installPlanMirror(
    options: Options & {
      onStoreSet: (register: (key: string) => void) => void;
      onChoice: () => void;
    },
  ): {
    flush(options: { keepalive: boolean }): Promise<void>;
    stop(): void;
    resume(keys: string[]): void;
  };
  export function planConflicts(ls: Storage, tab: unknown): string[];
  export function useOtherPlan(options: Options): void;
  export function keepThisPlan(options: Options): Promise<{ kept: string[]; failed: string[] }>;
}
