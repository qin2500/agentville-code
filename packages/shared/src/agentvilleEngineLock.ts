/** The Agentville engine's lock file names the process that runs the engine, or is about to. */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const ENGINE_LOCK_FILE = "engine.lock";

type Join = (...parts: ReadonlyArray<string>) => string;

/** Where the engine keeps its lock and its bridge token; the engine's `engineHome` decides the same. */
export const engineHome = (env: NodeJS.ProcessEnv, homeDirectory: string, join: Join): string =>
  env.AGENTVILLE_DATA_DIR ||
  join(env.XDG_CONFIG_HOME || join(homeDirectory, ".config"), "agentville");

export const engineLockFile = (env: NodeJS.ProcessEnv, homeDirectory: string, join: Join) =>
  join(engineHome(env, homeDirectory, join), ENGINE_LOCK_FILE);

const decodeLock = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ pid: Schema.Number, port: Schema.Number })),
);

/**
 * Whether the engine itself has the port, even if it is too busy to answer. An engine that finds its
 * port taken lets go of the lock while it waits, so the lock never belongs to another program's port.
 * `pid` is who listens there; without it the lock alone counts, so that no engine is taken for
 * another program.
 */
export const engineHasPort = Effect.fn("engineHasPort")(function* (
  lockFile: string,
  port: number,
  pid: number | null,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const lock = decodeLock(
    yield* fileSystem.readFileString(lockFile).pipe(Effect.orElseSucceed(() => "")),
  );
  return (
    Option.isSome(lock) && lock.value.port === port && (pid === null || lock.value.pid === pid)
  );
});
