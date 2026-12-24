declare module "*upstream/web/src/village-engine.js" {
  /** The vendored engine's own village page over its app state. */
  export function createEngine(app: object): {
    update(): void;
    key(key: string): void;
    destroy(): void;
    describe: import("./testing/mountVillage").Canvas["describe"];
    debug: import("./testing/mountVillage").Canvas["debug"];
  };
}
