// oxlint-disable effecttsgo/node-builtin-import -- the probe under test speaks raw node:http, so the test serves a real truncated response.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";

import { keepsRunningServer, probe, sshHelperCommand } from "./sshHelper.ts";

const runtime = (fields: Record<string, unknown>) =>
  JSON.stringify({ version: 1, pid: 42, port: 3773, ...fields });

it("keeps a same-or-newer server and replaces an older or unidentified one", () => {
  assert.isTrue(keepsRunningServer(runtime({ serverVersion: "0.1.6" }), 42, "0.1.6"));
  assert.isTrue(
    keepsRunningServer(runtime({ serverVersion: "0.1.7-nightly.20261102.4080" }), 42, "0.1.6"),
  );
  assert.isFalse(
    keepsRunningServer(runtime({ serverVersion: "0.1.7-nightly.20261102.4080" }), 42, "0.1.7"),
  );
  assert.isFalse(keepsRunningServer(runtime({ serverVersion: "0.1.5" }), 42, "0.1.6"));
  assert.isFalse(keepsRunningServer(runtime({ serverVersion: "0.1.6" }), 7, "0.1.6"));
  assert.isFalse(keepsRunningServer(runtime({}), 42, "0.1.6"));
  assert.isFalse(keepsRunningServer(runtime({ serverVersion: "latest" }), 42, "0.1.6"));
  assert.isFalse(keepsRunningServer("", 42, "0.1.6"));
});

it("treats a response cut off mid-body as not ready", async () => {
  const server = NodeHttp.createServer((_request, response) => {
    response.writeHead(200);
    response.write("partial", () => response.socket?.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as NodeNet.AddressInfo;
    assert.strictEqual(await probe(port, 500), "not-ready");
  } finally {
    server.close();
  }
});

// T3 Code prefers the same port, so it can hold the one a crashed server of ours recorded.
it.effect("takes a record for a running server only while its owner holds the home", () =>
  Effect.gen(function* () {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ssh-helper-record-"));
    const written: string[] = [];
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    try {
      const userdata = NodePath.join(home, "userdata");
      NodeFS.mkdirSync(userdata);
      const record = NodePath.join(userdata, "server-runtime.json");
      NodeFS.writeFileSync(
        record,
        JSON.stringify({
          pid: process.pid,
          port: 3773,
          origin: "http://127.0.0.1:3773",
          ownerId: "crashed",
        }),
      );
      const runtimePort = Command.runWith(sshHelperCommand, { version: "0.0.0" })([
        "runtime-port",
        record,
      ]).pipe(Effect.provide(NodeServices.layer));
      yield* runtimePort;
      assert.deepEqual(written, []);
      assert.strictEqual(process.exitCode, 1);
      process.exitCode = 0;
      using lock = new NodeSqlite.DatabaseSync(NodePath.join(userdata, "server-owner.sqlite"));
      lock.exec("BEGIN EXCLUSIVE;");
      yield* runtimePort;
      assert.deepEqual(written, [`${process.pid} 3773 127.0.0.1`]);
    } finally {
      process.exitCode = 0;
      write.mockRestore();
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  }),
);
