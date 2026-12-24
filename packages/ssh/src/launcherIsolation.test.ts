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

    // T3 Code prefers the same port, so it can hold the one a crashed server of ours recorded.
    it.effect("does not take a leftover record for a running server", () =>
      Effect.gen(function* () {
        const script = /node - "\$DEFAULT_RUNTIME_FILE" <<'NODE'\n([\s\S]*?)\nNODE\n/u.exec(
          yield* captureLauncher,
        )?.[1];
        assert.isDefined(script);
        const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ssh-leftover-record-"));
        try {
          const record = NodePath.join(root, "server-runtime.json");
          NodeFS.writeFileSync(
            record,
            JSON.stringify({
              pid: process.pid,
              port: 3773,
              origin: "http://127.0.0.1:3773",
              ownerId: "crashed",
            }),
          );
          const running = () =>
            NodeChildProcess.spawnSync(process.execPath, ["-", record], {
              input: script,
              encoding: "utf8",
            }).stdout;
          assert.equal(running(), "");
          using lock = new NodeSqlite.DatabaseSync(NodePath.join(root, "server-owner.sqlite"));
          assert.equal(running(), "");
          lock.exec("BEGIN EXCLUSIVE;");
          assert.equal(running(), `${process.pid} 3773 127.0.0.1`);
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }),
    );
  },
);
