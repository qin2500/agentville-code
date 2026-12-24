// oxlint-disable effecttsgo/node-builtin-import -- Runs the generated launcher in a real shell and Node.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

import {
  captureLauncher,
  captureLauncherFor,
  capturePairingFor,
  captureStateKey,
  captureStop,
  runLauncher,
} from "./launcherTestHarness.ts";

const APP_VERSION = "1.2.3";
const RUNNER = { archiveVersion: APP_VERSION } as const;

// T3 Code and this app name a connection's folder the same way, so both find each other's record.
const hosts = [
  { name: "T3 Code of the same version is running", version: APP_VERSION, running: true },
  { name: "T3 Code of another version is running", version: "9.9.9", running: true },
  { name: "T3 Code of the same version is installed", version: APP_VERSION, running: false },
  { name: "T3 Code of another version is installed", version: "9.9.9", running: false },
  { name: "T3 Code is not installed", version: undefined, running: false },
] as const;

type Run = ReturnType<typeof runLauncher>;

const assertT3CodeUntouched = (run: Run) => {
  assert.deepEqual(run.t3TreeAfter, run.t3TreeBefore);
  assert.deepEqual(run.t3Calls, []);
  // Nothing was signalled, and nothing asked T3 Code's port for an answer.
  assert.deepEqual(
    run.events.filter((event) => /^kill|^probe 4888/u.test(event)),
    [],
  );
};

type Host = (typeof hosts)[number];
const hostWith = ({ version, running }: Host, avcode?: string) =>
  captureStateKey.pipe(
    Effect.map((stateKey) => ({
      ...(version === undefined ? {} : { t3Code: { version, running, stateKey } }),
      ...(avcode === undefined ? {} : { avcode }),
    })),
  );

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "an SSH host that has T3 Code",
  () => {
    it.effect.each(hosts)("starts its own server from avcode when $name", (t3Code) =>
      Effect.gen(function* () {
        const run = runLauncher(yield* captureLauncherFor(RUNNER), {
          archive: true,
          host: yield* hostWith(t3Code, APP_VERSION),
        });
        assertT3CodeUntouched(run);
        assert.deepInclude(run.output, { remotePort: 5999, serverKind: "managed" });
        assert.match(run.startedArgs.join(), / serve .*--base-dir ~\/\.agentville-code$/u);
      }),
    );

    it.effect.each(hosts)("starts its own server from a source checkout when $name", (t3Code) =>
      Effect.gen(function* () {
        const run = runLauncher(yield* captureLauncher, { host: yield* hostWith(t3Code) });
        assertT3CodeUntouched(run);
        assert.deepInclude(run.output, { remotePort: 5999, serverKind: "managed" });
        assert.match(run.startedArgs.join(), / serve .*--base-dir ~\/\.agentville-code$/u);
      }),
    );

    it.effect.each(
      hosts.flatMap((host) => [
        { ...host, avcode: undefined, says: "avcode is not on the login shell's PATH" },
        { ...host, avcode: "1.2.2", says: "has avcode v1.2.2" },
      ]),
    )("leaves nothing behind without its avcode (it has $avcode) when $name", (options) =>
      Effect.gen(function* () {
        const host = yield* hostWith(options, options.avcode);
        for (const script of [
          yield* captureLauncherFor(RUNNER),
          yield* capturePairingFor(RUNNER),
        ]) {
          const run = runLauncher(script, { archive: true, allowFailure: true, host });
          assertT3CodeUntouched(run);
          assert.notEqual(run.status, 0);
          assert.include(run.stderr, options.says);
          assert.include(run.stderr, "docs/agentville/DEV.md");
          assert.match(
            run.stderr,
            /^Agentville Code opens its own environment .* It starts empty/u,
          );
          assert.include(run.stderr, "stay in T3 Code");
          assert.include(run.stderr, "remove it and add it again");
          assert.notMatch(run.stderr, /download|https?:/iu);
          assert.deepEqual(run.ownTree, []);
        }
      }),
    );

    it.effect.each(hosts)("pairs with its own server when $name", (t3Code) =>
      Effect.gen(function* () {
        const run = runLauncher(yield* capturePairingFor(RUNNER), {
          archive: true,
          host: yield* hostWith(t3Code, APP_VERSION),
        });
        assertT3CodeUntouched(run);
        assert.deepEqual(run.output, { credential: "avcode" });
      }),
    );

    it.effect.each(hosts)("disconnects without stopping anything when $name", (t3Code) =>
      Effect.gen(function* () {
        const script = yield* captureStop;
        assert.include(script, `ssh-launch/${yield* captureStateKey}`);
        const run = runLauncher(script, { host: yield* hostWith(t3Code) });
        assertT3CodeUntouched(run);
        assert.deepEqual(run.ownTree, []);
      }),
    );

    it.effect("prefers a port of its own, not T3 Code's", () =>
      Effect.gen(function* () {
        const script = yield* captureLauncherFor(RUNNER);
        assert.match(script, /pick-port "\$PORT_FILE" "4773" /u);
        assert.notInclude(script, "3773");
      }),
    );

    // T3 Code can take the port between the pick and the bind, and then answers in our place.
    it.effect.each(["none", "another port", "another process"] as const)(
      "fails instead of reporting a port that its server does not serve (the record names %s)",
      (serverRecord) =>
        Effect.gen(function* () {
          const run = runLauncher(yield* captureLauncher, { serverRecord, allowFailure: true });
          assert.equal(run.status, 1);
          assert.include(run.stderr, "did not become ready on 127.0.0.1:5999");
          assert.isFalse(
            run.ownTree.some((entry) => /test-target\/(pid|port|managed) /u.test(entry)),
          );
        }),
    );

    it.effect("stops a server that never got ready, also over a cut connection", () =>
      Effect.gen(function* () {
        const script = yield* captureLauncher;
        for (const outputClosed of [false, true]) {
          const run = runLauncher(script, {
            serverRecord: "none",
            serverHangs: true,
            outputClosed,
            allowFailure: true,
          });
          assert.lengthOf(
            run.events.filter((event) => event.startsWith("kill ")),
            1,
            `outputClosed: ${outputClosed}`,
          );
          assert.isFalse(run.startedServerLeft);
          assert.isFalse(
            run.ownTree.some((entry) => /test-target\/(pid|port|managed) /u.test(entry)),
          );
        }
      }),
    );

    // Once the server is gone, its PID can be another program's.
    it.effect("signals nothing when the server it started is gone", () =>
      Effect.gen(function* () {
        const run = runLauncher(yield* captureLauncher, {
          serverRecord: "none",
          allowFailure: true,
        });
        assert.include(run.stderr, "did not become ready on 127.0.0.1:5999");
        assert.deepEqual(
          run.events.filter((event) => event.startsWith("kill ")),
          [],
        );
      }),
    );

    it.effect.each([
      // T3 Code's record, and ours from before it had the app's name.
      {
        record: {},
        says: "An older Agentville Code build or T3 Code is running here (PID @). Stop it, then connect again.",
        within: 1_000,
      },
      // Our own server that has not answered yet, and a record that a crashed one left.
      { record: { app: "agentville-code" }, says: "did not become ready", within: undefined },
      { record: { pid: 99_999_999 }, says: "did not become ready", within: undefined },
    ])("says who holds the folder when its record is $record", ({ record, says, within }) =>
      Effect.gen(function* () {
        for (const archive of [false, true]) {
          const run = runLauncher(yield* archive ? captureLauncherFor(RUNNER) : captureLauncher, {
            archive,
            serverOwner: { machine: "unused.sqlite", held: false },
            ownerRecord: {
              version: 1,
              pid: process.pid,
              port: 4888,
              origin: "http://0.0.0.0:4888",
              ownerId: "other",
              startedAt: "2026-12-23T00:00:00.000Z",
              ...record,
            },
            // A minute's wait takes too long with real processes, so the clock skips most of it.
            ...(within === undefined ? { clockJump: 59_500 } : {}),
            allowFailure: true,
          });
          assert.equal(run.status, 1);
          assert.include(run.stderr, says.replace("@", String(process.pid)));
          if (within !== undefined) assert.isAtMost(run.now, within);
          assert.isFalse(run.events.some((event) => /^(start|kill) /u.test(event)));
        }
      }),
    );

    // T3CODE_TAILSCALE_SERVE would publish our server on the tailnet. AGENTVILLE_CODE_HOME would
    // send the `avcode` commands of agents there to another folder than the server's.
    it.effect("gives its programs neither app's variables from the login shell", () =>
      Effect.gen(function* () {
        const env = {
          T3CODE_TAILSCALE_SERVE: "1",
          T3CODE_HOME: "/somewhere/else",
          T3CODE_LONG: "two\nlines",
          AGENTVILLE_CODE_HOME: "/somewhere/else",
        };
        const host = { avcode: APP_VERSION };
        const launched = runLauncher(yield* captureLauncherFor(RUNNER), {
          archive: true,
          host,
          env,
        });
        assert.deepInclude(launched.output, { remotePort: 5999, serverKind: "managed" });
        assert.deepEqual(launched.inherited, [""]);
        const paired = runLauncher(yield* capturePairingFor(RUNNER), { archive: true, host, env });
        assert.deepEqual(paired.output, { credential: "avcode" });
        assert.deepEqual(paired.inherited, [""]);
      }),
    );

    // T3 Code can be pointed at our folder, and a server of ours can crash and leave its record.
    it.effect("takes only a record of its own running server", () =>
      Effect.gen(function* () {
        const script = /node - "\$DEFAULT_RUNTIME_FILE" <<'NODE'\n([\s\S]*?)\nNODE\n/u.exec(
          yield* captureLauncher,
        )?.[1];
        assert.isDefined(script);
        const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ssh-leftover-record-"));
        try {
          const record = NodePath.join(root, "server-runtime.json");
          const ours = {
            app: "agentville-code",
            pid: process.pid,
            port: 4773,
            origin: "http://127.0.0.1:4773",
            ownerId: "crashed",
          };
          const write = (fields: object) =>
            NodeFS.writeFileSync(record, JSON.stringify({ ...ours, ...fields }));
          write({});
          const running = () =>
            NodeChildProcess.spawnSync(process.execPath, ["-", record], {
              input: script,
              encoding: "utf8",
            }).stdout;
          assert.equal(running(), "");
          using lock = new NodeSqlite.DatabaseSync(NodePath.join(root, "server-owner.sqlite"));
          assert.equal(running(), "");
          lock.exec("BEGIN EXCLUSIVE;");
          assert.equal(running(), `${process.pid} 4773 127.0.0.1`);
          write({ app: undefined });
          assert.equal(running(), "");
          write({ ownerId: undefined });
          assert.equal(running(), "");
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }),
    );
  },
);
