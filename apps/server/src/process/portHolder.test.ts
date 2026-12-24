/** Asks this computer's own system about a program that this test starts. */
// oxlint-disable effecttsgo/node-builtin-import -- starts a real program on a real port.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { lsofPortHolderCommand } from "@t3tools/shared/portHolder";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";

import { layer, PortHolders } from "./portHolder.ts";

/** Takes connections and never answers. */
const SILENT = `
const server = require("node:net").createServer(() => {});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
`;

const silentProgram = Effect.acquireRelease(
  Effect.promise(async () => {
    const program = NodeChildProcess.spawn(process.execPath, ["-e", SILENT], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [port] = await NodeEvents.EventEmitter.once(program.stdout, "data");
    return { program, port: Number(port) };
  }),
  ({ program }) => Effect.sync(() => program.kill()),
);

it.live("finds the program that listens on a port, by its name and process id", () =>
  Effect.gen(function* () {
    const holders = yield* PortHolders;
    const platform = yield* HostProcess.Platform;
    // Minimal Linux systems have no lsof. Then a person reads the text without a name.
    const canAsk =
      platform === "win32" || NodeFS.existsSync(lsofPortHolderCommand(platform, 1).command);
    const { program, port } = yield* silentProgram;
    const found = yield* holders.find(port);
    if (canAsk) {
      expect(found?.pid).toBe(program.pid);
      expect(found?.name).toMatch(/^node(\.exe)?$/i);
    } else expect(found).toBeNull();

    program.kill();
    yield* Effect.promise(() => NodeEvents.EventEmitter.once(program, "exit"));
    expect(yield* holders.find(port)).toBeNull();
  }).pipe(Effect.scoped, Effect.provide(layer.pipe(Layer.provideMerge(NodeServices.layer)))),
);
