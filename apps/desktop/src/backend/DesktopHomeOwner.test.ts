// oxlint-disable effecttsgo/node-builtin-import -- Spawns a real process that holds the ownership lock.
import * as NodeChildProcess from "node:child_process";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopHomeOwner from "./DesktopHomeOwner.ts";

const withTempHome = <A, E>(
  run: (
    userdata: string,
  ) => Effect.Effect<
    A,
    E,
    DesktopEnvironment.DesktopEnvironment | FileSystem.FileSystem | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-desktop-home-owner-" });
    yield* fs.makeDirectory(`${home}/userdata`, { recursive: true });
    return yield* run(`${home}/userdata`).pipe(
      Effect.provide(
        DesktopEnvironment.layer({
          dirname: "/repo/apps/desktop/src",
          homeDirectory: home,
          platform: "linux",
          processArch: "x64",
          appVersion: "0.0.0",
          appPath: "/repo",
          isPackaged: true,
          resourcesPath: "/missing/resources",
          runningUnderArm64Translation: false,
        }).pipe(
          Layer.provide(
            Layer.mergeAll(
              NodeServices.layer,
              DesktopConfig.layerTest({ AGENTVILLE_CODE_HOME: home }),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer));

describe("DesktopHomeOwner.awaitHomeOwnershipRelease", () => {
  it.effect("waits for a shutting-down owner to release the lock, then gives up", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        assert.isTrue(yield* DesktopHomeOwner.awaitHomeOwnershipRelease());

        const lock = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
        lock.exec("BEGIN EXCLUSIVE;");
        const released = yield* Effect.forkChild(DesktopHomeOwner.awaitHomeOwnershipRelease());
        yield* TestClock.adjust("5 seconds");
        lock.close();
        yield* TestClock.adjust("1 second");
        assert.isTrue(yield* Fiber.join(released));

        const held = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
        held.exec("BEGIN EXCLUSIVE;");
        const owned = yield* Effect.forkChild(DesktopHomeOwner.awaitHomeOwnershipRelease());
        yield* TestClock.adjust("1 minute");
        assert.isFalse(yield* Fiber.join(owned));
        held.close();
      }),
    ),
  );
});

// A process holding the ownership lock with the command line the SSH launch script starts.
const spawnSshLaunchedOwner = (userdata: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const child = NodeChildProcess.spawn(
        process.execPath,
        [
          "-e",
          `const db = new (require("node:sqlite").DatabaseSync)(${JSON.stringify(`${userdata}/server-owner.sqlite`)}); db.exec("BEGIN EXCLUSIVE"); console.log("held"); setInterval(() => {}, 1000);`,
          "serve",
          "--host",
          "127.0.0.1",
          "--port",
          "3999",
        ],
        { stdio: ["ignore", "pipe", "inherit"] },
      );
      await new Promise((resolve) => child.stdout.once("data", resolve));
      return child;
    }),
    (child) => Effect.sync(() => child.kill("SIGKILL")),
  );

describe("DesktopHomeOwner.reclaimHomeFromSshServer", () => {
  it.live("stops only a same-or-older server launched over SSH and holds the launch lock", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = userdata.slice(0, -"/userdata".length);
        const owner = yield* spawnSshLaunchedOwner(userdata);
        const writeRuntime = (serverVersion: string, app: string | null = "agentville-code") =>
          fs.writeFileString(
            `${userdata}/server-runtime.json`,
            JSON.stringify({
              version: 1,
              ...(app === null ? {} : { app }),
              pid: owner.pid,
              port: 3999,
              serverVersion,
            }),
          );
        yield* writeRuntime("0.0.0");
        assert.isFalse(yield* DesktopHomeOwner.reclaimHomeFromSshServer());

        yield* fs.makeDirectory(`${home}/ssh-launch/key`, { recursive: true });
        yield* fs.writeFileString(`${home}/ssh-launch/key/managed`, "managed\n");
        yield* fs.writeFileString(`${home}/ssh-launch/key/pid`, `${owner.pid}\n`);
        yield* writeRuntime("0.0.1");
        assert.isFalse(yield* DesktopHomeOwner.reclaimHomeFromSshServer());
        assert.isNull(owner.exitCode ?? owner.signalCode);

        // T3 Code launches its servers the same way, and its folder can be this one, or a link to
        // it. Its record has no app name; another app's would have another.
        for (const app of [null, "another-app"]) {
          yield* writeRuntime("0.0.0", app);
          assert.isFalse(yield* DesktopHomeOwner.reclaimHomeFromSshServer());
          assert.isNull(owner.exitCode ?? owner.signalCode);
          assert.isFalse(yield* fs.exists(`${home}/ssh-launch/.launch.lock`));
        }

        yield* writeRuntime("0.0.0");
        const launchLock = `${home}/ssh-launch/.launch.lock`;
        const lockRemoved = yield* Deferred.make<void>();
        const reclaimed = yield* DesktopHomeOwner.reclaimHomeFromSshServer().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            remove: (path, options) =>
              fs
                .remove(path, options)
                .pipe(
                  Effect.tap(() =>
                    path === launchLock ? Deferred.succeed(lockRemoved, undefined) : Effect.void,
                  ),
                ),
          }),
        );
        assert.isTrue(reclaimed);
        if (owner.signalCode === null) {
          yield* Effect.promise(() => new Promise((resolve) => owner.once("exit", resolve)));
        }
        assert.strictEqual(owner.signalCode, "SIGTERM");
        assert.strictEqual(yield* fs.readFileString(launchLock), `${process.pid}\n`);

        const backend = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
        backend.exec("BEGIN EXCLUSIVE;");
        yield* Deferred.await(lockRemoved);
        assert.isFalse(yield* fs.exists(launchLock));
        backend.close();
      }).pipe(Effect.scoped),
    ),
  );
});

describe("DesktopHomeOwner.awaitHomeAvailable", () => {
  it.live("reclaims a server launched over SSH that records itself while startup waits", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = userdata.slice(0, -"/userdata".length);
        const runtimePath = `${userdata}/server-runtime.json`;
        const owner = yield* spawnSshLaunchedOwner(userdata);
        yield* fs.makeDirectory(`${home}/ssh-launch/key`, { recursive: true });
        yield* fs.writeFileString(`${home}/ssh-launch/key/managed`, "managed\n");
        yield* fs.writeFileString(`${home}/ssh-launch/key/pid`, `${owner.pid}\n`);
        const runtime = JSON.stringify({
          version: 1,
          app: "agentville-code",
          pid: owner.pid,
          port: 3999,
          serverVersion: "0.0.0",
        });

        // The server writes its runtime metadata only after the first reclaim attempt found none.
        const available = yield* DesktopHomeOwner.awaitHomeAvailable().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            readFileString: (file, encoding) =>
              fs
                .readFileString(file, encoding)
                .pipe(
                  Effect.tapError(() =>
                    file === runtimePath ? fs.writeFileString(runtimePath, runtime) : Effect.void,
                  ),
                ),
          }),
        );
        assert.isTrue(available);
        if (owner.signalCode === null) {
          yield* Effect.promise(() => new Promise((resolve) => owner.once("exit", resolve)));
        }
        assert.strictEqual(owner.signalCode, "SIGTERM");
      }).pipe(Effect.scoped),
    ),
  );
});

describe("DesktopHomeOwner.homeOwnedMessage", () => {
  it("gives a background service owner a stop command that names the T3 home", () => {
    const message = DesktopHomeOwner.homeOwnedMessage(
      Option.some({
        app: "agentville-code",
        pid: 24684,
        port: 3773,
        serviceManaged: true,
        serverVersion: "0.1.16",
      }),
      "C:\\Users\\me\\.t3",
    );
    assert.notInclude(message, "`t3 ");
    assert.match(message, /avcode service uninstall --base-dir \S+/);
    assert.include(message, 'avcode service uninstall --base-dir "C:\\Users\\me\\.t3"');
  });

  // The record of T3 Code's service has no app name, like that of an older build of ours.
  it("names both apps' stop commands when a service without an app name holds the folder", () => {
    const message = DesktopHomeOwner.homeOwnedMessage(
      Option.some({ pid: 24684, port: 3773, serviceManaged: true, serverVersion: "0.1.16" }),
      "/srv/t3",
    );
    assert.match(message, /^T3 Code's background service, .*\(PID 24684, port 3773\)/u);
    assert.include(message, '`t3 service uninstall --base-dir "/srv/t3"`');
    assert.include(message, '`avcode service uninstall --base-dir "/srv/t3"`');
    assert.include(message, "set AGENTVILLE_CODE_HOME to another folder");
  });

  it("doesn't call a server ours when its record has no app name", () => {
    const message = DesktopHomeOwner.homeOwnedMessage(
      Option.some({ pid: 24684, port: 3773, serverVersion: "0.1.16" }),
      "/srv/t3",
    );
    assert.match(message, /^T3 Code, or an older build of .*\(PID 24684, port 3773\)/u);
    assert.include(message, "This app doesn't stop it.");
    assert.include(message, "set AGENTVILLE_CODE_HOME to another folder");
    assert.notInclude(message, "Another ");
  });

  const ownedBy = (app: string | undefined, serviceManaged = false) =>
    DesktopHomeOwner.homeOwnedMessage(
      Option.some({ ...(app !== undefined && { app }), pid: 24684, port: 3773, serviceManaged }),
      "/srv/t3",
    );

  it("names another app by the name in its record", () => {
    const message = ownedBy("some-other-code");
    assert.match(message, /^An app named "some-other-code" is using .*\(PID 24684, port 3773\)/u);
    assert.include(message, "This app doesn't stop it.");
    assert.notInclude(message, "older build");
    assert.notMatch(message, /^T3 Code/u);

    const service = ownedBy("some-other-code", true);
    assert.match(service, /^The background service of an app named "some-other-code" is using /u);
    // We don't know that app's command, and ours or T3 Code's would not stop it.
    assert.notInclude(service, "service uninstall");
  });

  it("names no app when the record has no name", () => {
    assert.match(ownedBy(undefined), /^T3 Code, or an older build of /u);
    assert.match(ownedBy(undefined, true), /^T3 Code's background service, /u);
  });

  it("shows a name from another app's file as short, plain text", () => {
    const named = (app: string) => /^An app named "(.*?)" is using /u.exec(ownedBy(app))?.[1];
    assert.strictEqual(named("  a\r\nb\u0000\u001b[31m\u202ec\u200b\u2028d  "), "a b [31m c d");
    assert.strictEqual(named("<b>{pid}</b> ${x} %s"), "<b>{pid}</b> ${x} %s");
    assert.strictEqual(named("x".repeat(40)), "x".repeat(40));
    assert.strictEqual(named("x".repeat(100_000)), `${"x".repeat(40)}…`);
    // Cut between characters, not inside one.
    assert.strictEqual(named("a" + "\u{1f600}".repeat(60)), `a${"\u{1f600}".repeat(39)}…`);
    for (const app of ["", " \n\t", "\u0000\u202e\u200b", "\ud800", "--", "\"'`"]) {
      assert.strictEqual(ownedBy(app), ownedBy(undefined), JSON.stringify(app));
      assert.strictEqual(ownedBy(app, true), ownedBy(undefined, true), JSON.stringify(app));
    }
  });

  it("names a known home when no owner is recorded, and stays generic when the home is unknown", () => {
    assert.include(
      DesktopHomeOwner.unknownHomeOwnerMessage("/home/me/.t3"),
      '`avcode service uninstall --base-dir "/home/me/.t3"`',
    );
    assert.notInclude(DesktopHomeOwner.unknownHomeOwnerMessage(null), '--base-dir "');
  });
});
