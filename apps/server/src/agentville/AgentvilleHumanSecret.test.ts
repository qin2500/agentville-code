/**
 * The desktop app's per-launch secret in the real server: it arrives on fd 3 as the app sends it,
 * opens the person-only routes, and reaches no agent's environment or arguments, no output and no
 * file, a heap snapshot included. The fake `codex` and `claude` stand in for the agents it starts.
 */
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- starts the real server as a child process and talks to it over HTTP.
import { expect, it } from "@effect/vitest";
import {
  AuthAccessTokenType,
  AuthEnvironmentBootstrapTokenType,
  AuthTokenExchangeGrantType,
  type DesktopBackendBootstrap,
} from "@t3tools/contracts";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as NodeStream from "node:stream";
import * as NodeURL from "node:url";
import { vi } from "vite-plus/test";

const SECRET = "c0ffee".repeat(10) + "abcd";
const TOKEN = "desktop-bootstrap-token-for-this-test";
const BIN = NodeURL.fileURLToPath(new URL("../bin.ts", import.meta.url));

const listen = async (handler: NodeHttp.RequestListener) => {
  const server = NodeHttp.createServer(handler).listen(0, "127.0.0.1");
  await NodeEvents.EventEmitter.once(server, "listening");
  return { server, port: (server.address() as NodeNet.AddressInfo).port };
};

const filesUnder = (dir: string): ReadonlyArray<string> =>
  NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => NodePath.join(entry.parentPath, entry.name));

// Shell scripts stand in for the agents, which Windows cannot start by name.
it.skipIf(!symlinksSupported || NodePath.sep === "\\")(
  "keeps the desktop secret from its agents, its output and its files",
  async () => {
    const dir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-human-secret-")),
    );
    const [bin, dumps, home] = ["bin", "dumps", "home"].map((name) => {
      const path = NodePath.join(dir, name);
      NodeFS.mkdirSync(path);
      return path;
    }) as [string, string, string];
    for (const name of ["codex", "claude"]) {
      const script = `#!/bin/sh\n{ echo "$0 $*"; env; } > "${dumps}/${name}-$$"\necho 1.0.0\n`;
      NodeFS.writeFileSync(NodePath.join(bin, name), script, { mode: 0o755 });
    }
    const seen: Array<NodeHttp.IncomingHttpHeaders> = [];
    // The engine answers a decision late, so its request is still open for the heap snapshot.
    const snapshotWritten = Promise.withResolvers<void>();
    const engine = await listen(async (request, response) => {
      if (request.url === "/api/gateway/outbox/decide") {
        seen.push(request.headers);
        await snapshotWritten.promise;
      }
      response.setHeader("content-type", "application/json");
      response.end("{}");
    });
    const free = await listen(() => {});
    free.server.close();

    let output = "";
    const server = NodeChildProcess.spawn(process.execPath, [BIN, "--bootstrap-fd", "3"], {
      cwd: dir,
      env: {
        PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
        HOME: home,
        SHELL: "/bin/sh",
        TMPDIR: NodeOS.tmpdir(),
        T3CODE_TELEMETRY_ENABLED: "false",
        T3CODE_LOG_LEVEL: "Debug",
        AGENTVILLE_ENGINE_URL: `http://127.0.0.1:${engine.port}`,
      },
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    });
    try {
      for (const stream of [server.stdout!, server.stderr!]) {
        stream.on("data", (chunk: Buffer) => (output += chunk.toString()));
      }
      const bootstrap: DesktopBackendBootstrap = {
        mode: "desktop",
        noBrowser: true,
        port: free.port,
        t3Home: NodePath.join(home, "t3"),
        host: "127.0.0.1",
        desktopBootstrapToken: TOKEN,
        desktopHumanSecret: SECRET,
        shellEnvironmentPrepared: true,
        tailscaleServeEnabled: false,
        tailscaleServePort: 443,
      };
      (server.stdio[3] as NodeStream.Writable).end(`${JSON.stringify(bootstrap)}\n`);

      const url = `http://127.0.0.1:${free.port}`;
      const token = await vi.waitFor(
        async () => {
          if (server.exitCode !== null) throw new Error(`The server exited:\n${output}`);
          const response = await fetch(`${url}/oauth/token`, {
            method: "POST",
            body: new URLSearchParams({
              grant_type: AuthTokenExchangeGrantType,
              subject_token: TOKEN,
              subject_token_type: AuthEnvironmentBootstrapTokenType,
              requested_token_type: AuthAccessTokenType,
            }),
          });
          const body = (await response.json()) as { access_token?: string };
          if (!body.access_token) throw new Error(JSON.stringify(body));
          return body.access_token;
        },
        { timeout: 60_000, interval: 250 },
      );
      const decide = (headers: Record<string, string>) =>
        fetch(`${url}/api/agentville/gateway/outbox/decide`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, ...headers },
        });
      expect((await decide({})).status).toBe(403);
      expect((await decide({ "x-agentville-human": "0".repeat(64) })).status).toBe(403);
      expect(seen).toEqual([]);
      const decided = decide({ "x-agentville-human": SECRET });
      await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: 10_000 });
      expect(seen[0]!["x-agentville-human"]).toBeUndefined();

      // The server writes its whole memory to a file on this signal.
      server.kill("SIGUSR2");
      await vi.waitFor(() => expect(output).toContain("Wrote heap snapshot."), {
        timeout: 60_000,
        interval: 250,
      });
      snapshotWritten.resolve();
      await decided;

      await vi.waitFor(
        () =>
          expect(NodeFS.readdirSync(dumps).map((file) => file.split("-")[0])).toContain("codex"),
        { timeout: 60_000, interval: 250 },
      );
    } finally {
      server.kill();
      if (server.exitCode === null && server.signalCode === null) {
        await NodeEvents.EventEmitter.once(server, "exit");
      }
      engine.server.closeAllConnections();
      engine.server.close();
    }
    // Not while the server runs: the temporary folders it writes through can go while they are listed.
    const files = filesUnder(dir);
    const holding = files.filter((file) => NodeFS.readFileSync(file).includes(SECRET));
    const agents = filesUnder(dumps).map((file) => NodeFS.readFileSync(file, "utf8"));
    NodeFS.rmSync(dir, { recursive: true, force: true });
    expect(files.some((file) => file.endsWith(".heapsnapshot"))).toBe(true);
    expect(agents.length).toBeGreaterThan(0);
    for (const agent of agents) expect(agent).toContain(`HOME=${home}`);
    expect(holding).toEqual([]);
    expect(output).not.toContain(SECRET);
  },
);
