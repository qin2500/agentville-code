import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { engineHasPort, engineLockFile } from "./agentvilleEngineLock.ts";

it.effect("knows the engine by its lock, and no other program on its port", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fileSystem.makeTempDirectoryScoped();
    const lockFile = engineLockFile({}, home, path.join);
    expect(lockFile).toBe(path.join(home, ".config", "agentville", "engine.lock"));
    expect(yield* engineHasPort(lockFile, 5275, 42)).toBe(false);
    expect(yield* engineHasPort(lockFile, 5275, null)).toBe(false);

    yield* fileSystem.makeDirectory(path.dirname(lockFile), { recursive: true });
    yield* fileSystem.writeFileString(lockFile, '{"pid":42,"owner":"agentville","port":5275}');
    expect(yield* engineHasPort(lockFile, 5275, 42)).toBe(true);
    // Who listens is unknown, and the lock says an engine does.
    expect(yield* engineHasPort(lockFile, 5275, null)).toBe(true);
    // An engine that crashed left its lock behind, and another program took the port.
    expect(yield* engineHasPort(lockFile, 5275, 43)).toBe(false);
    expect(yield* engineHasPort(lockFile, 5276, 42)).toBe(false);

    yield* fileSystem.writeFileString(lockFile, '{"pid":');
    expect(yield* engineHasPort(lockFile, 5275, 42)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("looks where the engine keeps its lock", () => {
  const join = (...parts: ReadonlyArray<string>) => parts.join("/");
  expect(engineLockFile({ XDG_CONFIG_HOME: "/xdg" }, "/home", join)).toBe(
    "/xdg/agentville/engine.lock",
  );
  expect(engineLockFile({ AGENTVILLE_DATA_DIR: "/data" }, "/home", join)).toBe("/data/engine.lock");
});
