declare module "@matthxie/switchboard-city" {
  export function webStore(storage: Storage): {
    get(key: string, fallback?: unknown): unknown;
    set(key: string, value: unknown): void;
  };
  export function listWorlds(): { id: string; name: string }[];
  export function registerWorlds(worlds: unknown[]): void;
  export function createVillage(
    host: {
      visible(): boolean;
      openPanel?(href: string | null): void;
      select(id: string | null, options?: { pan?: boolean }): void;
      showQuiet(): void;
      activate(id: string): void;
    },
    options: {
      elements: {
        root: HTMLElement;
        canvas: HTMLCanvasElement;
        labels: HTMLElement;
        quietNote: HTMLElement;
      };
      store: unknown;
      world: string;
      assetsBase: string;
      fps: number;
      moverFps: number;
    },
  ): {
    setActive(active: boolean): void;
    setFps(fps: number): void;
    setSelected(id: string | null, options?: { pan?: boolean }): void;
    update(snapshot: unknown): void;
    release(): void;
    destroy(): void;
    describe(): {
      agents: { id: string; rect: { x: number; y: number; w: number; h: number } | null }[];
      loop: { active: boolean; frames: number; fps: number; moverFrames: number };
    };
  };
}
declare module "@matthxie/switchboard-city/adapters/agentville" {
  export function toSnapshot(
    payload: unknown,
    options: { reduceMotion: boolean; hideQuiet: boolean; selected?: string | null },
  ): unknown;
}
declare module "virtual:village-mods" {
  const mods: unknown[];
  export default mods;
}
