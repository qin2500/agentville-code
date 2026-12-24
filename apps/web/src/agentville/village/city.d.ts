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
      select(id: string | null, options?: { pan?: boolean }): void;
      showQuiet(): void;
      menu(id: string, at: { x: number; y: number }): void;
      activate(id: string, at: { x: number; y: number }): void;
      openPanel?(href?: string | null): void;
      /** After each frame. */
      render?(): void;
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
      /** Label icon markup by kind (needs-a-click, error, stalled, waiting). */
      icon?(kind: string): string;
      assetsBase: string;
      fps: number;
      moverFps: number;
    },
  ): {
    key(key: string): void;
    setBubbles(on: boolean): void;
    showAllTags(on: boolean): void;
    saveLayout(): void;
    setActive(active: boolean): void;
    setFps(fps: number): void;
    setSelected(id: string | null, options?: { pan?: boolean }): void;
    /** Where the camera is, or is flying to. */
    camera(): { v: 2; x: number; y: number; z: number };
    /** Goes there at once, stays there like after a zoom by hand, and saves it as the view. */
    setCamera(camera: { v: 2; x: number; y: number; z: number }): void;
    update(snapshot: unknown): void;
    release(): void;
    destroy(): void;
    describe(): {
      selected: string | null;
      camera: { x: number; y: number; z: number };
      projects: {
        name: string;
        tiles: { x: number; y: number; w: number; h: number };
        // The same ground as drawn, in canvas CSS pixels.
        rect: { x: number; y: number; w: number; h: number };
      }[];
      agents: {
        id: string;
        project: string | null;
        rect: { x: number; y: number; w: number; h: number } | null;
      }[];
      labels: { text: string; cls: string; x: number; y: number }[];
      badges: { id: string; kind: string }[];
      loop: { active: boolean; art: string; frames: number; fps: number; moverFrames: number };
    };
  };
}
declare module "@matthxie/switchboard-city/adapters/agentville" {
  export function toSnapshot(
    payload: unknown,
    options: {
      showHidden?: boolean;
      reduceMotion: boolean;
      hideQuiet: boolean;
      selected?: string | null;
    },
  ): unknown;
}
declare module "virtual:village-mods" {
  const mods: unknown[];
  export default mods;
}
