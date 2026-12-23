/**
 * PR chips and Important marks against the vendored Agentville engine: a fake Claude home, a fake
 * `gh` and a fake `claude`. Never touches real accounts, `~/.claude`, GitHub or port 5275.
 */
// oxlint-disable effecttsgo/node-builtin-import -- spawns the local vendored engine in a temp dir for fake-backend integration tests.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const UPSTREAM = NodePath.resolve(
  import.meta.dirname,
  "../../../../../packages/agentville-engine/upstream",
);
// The fixtures are node-shebang scripts, which Windows cannot run.
const isWindows = NodeOS.type() === "Windows_NT";

interface Homes {
  readonly IDS: Record<string, string>;
  readonly makeHome: (dir: string) => Record<string, string>;
}
interface ListedAgent {
  readonly id: string;
  readonly important: boolean;
  readonly color: string | null;
  readonly prs: ReadonlyArray<{
    readonly id: string;
    readonly state?: string;
    readonly review?: string | null;
    readonly checks?: { passed: number; failed: number; pending: number };
  }>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** A `gh` that says every asked-about pull request has merged with green checks. */
function fakeGh(dir: string) {
  const bin = NodePath.join(dir, "fake-gh");
  NodeFS.mkdirSync(bin);
  const pr = {
    state: "MERGED",
    isDraft: false,
    reviewDecision: "APPROVED",
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: { nodes: [{ status: "COMPLETED", conclusion: "SUCCESS" }] },
            },
          },
        },
      ],
    },
  };
  NodeFS.writeFileSync(
    NodePath.join(bin, "gh"),
    `#!${process.execPath}
const query = process.argv.at(-1);
const data = {};
for (const [, alias] of query.matchAll(/(p\\d+): repository/g)) data[alias] = { pullRequest: ${JSON.stringify(pr)} };
process.stdout.write(JSON.stringify({ data }));
`,
    { mode: 0o755 },
  );
  return bin;
}

async function fixture() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-menu-test-"));
  const homes = (await import(NodePath.join(UPSTREAM, "test/fixtures/make-home.mjs"))) as Homes;
  const env = homes.makeHome(root);
  const userHome = NodePath.join(root, "user-home");
  NodeFS.mkdirSync(userHome);
  const gh = fakeGh(root);
  let engine: NodeChildProcess.ChildProcess | undefined;

  async function stop() {
    const running = engine;
    engine = undefined;
    if (!running?.pid || running.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      running.once("exit", () => resolve());
      running.kill("SIGTERM");
    });
  }
  async function start(extra: Record<string, string>) {
    await stop();
    const port = await freePort();
    const child = NodeChildProcess.spawn(
      process.execPath,
      [NodePath.join(UPSTREAM, "server/cli.mjs")],
      {
        env: {
          ...env,
          PATH: `${gh}${NodePath.delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
          HOME: userHome,
          AGENTVILLE_PORT: String(port),
          AGENTVILLE_DATA_DIR: NodePath.join(root, "data"),
          AGENTVILLE_CLAUDE_BIN: NodePath.join(UPSTREAM, "test/fixtures/bin/claude-bg"),
          AGENTVILLE_HEADLESS: "1",
          AGENTVILLE_UPDATE_CHECK: "0",
          AGENTVILLE_OPEN_DISABLED: "1",
          ...extra,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    engine = child;
    await new Promise<void>((resolve, reject) => {
      let output = "";
      const read = (chunk: Buffer) => {
        output += chunk.toString("utf8");
        if (output.includes("Agentville running at ")) resolve();
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("exit", (code) => reject(new Error(`Engine exited ${code}: ${output}`)));
    });
    const base = `http://127.0.0.1:${port}`;
    const request = (path: string, init?: RequestInit) =>
      globalThis.fetch(base + path, {
        ...init,
        headers: { origin: base, "content-type": "application/json", "x-agentville-ui": "1" },
      });
    return {
      request,
      async agents() {
        const body = (await (await request("/api/agents")).json()) as {
          agents: ListedAgent[];
          fleet: { restore: { lost: number; sessions: number } | null };
        };
        return body;
      },
    };
  }
  return {
    root,
    claude: env.AGENTVILLE_CLAUDE_HOME!,
    ids: homes.IDS,
    start,
    async [Symbol.asyncDispose]() {
      await stop();
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
}

describe.skipIf(isWindows)("agent menu data from the vendored engine", () => {
  // oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- the engine's first PR poll is fixed at 30 s after start.
  it("[parity:A10] serves PR state, checks and review from the cache, then from live polling", async () => {
    await using home = await fixture();
    // The engine's first poll waits 30 s for the scans to fill in.
    const engine = await home.start({ AGENTVILLE_PR_POLL_MS: "1000" });
    const pr = async () =>
      (await engine.agents()).agents.flatMap((a) => a.prs).find((p) => p.id === "101");
    expect(await pr()).toMatchObject({
      state: "open",
      review: "required",
      checks: { passed: 7, failed: 1, pending: 2 },
    });
    await expect
      .poll(pr, { timeout: 45_000, interval: 1000 })
      .toMatchObject({ state: "merged", review: "approved", checks: { passed: 1, failed: 0 } });
  }, 60_000);

  // oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- starts the real engine twice.
  it("[parity:D6] [parity:D7] keeps the star and colour over a crash, and restore lists the agent", async () => {
    await using home = await fixture();
    const boot = Date.parse("2026-11-01T08:00:00Z");
    const id = `claude-code:${home.ids.soloTurn}`;
    let engine = await home.start({ AGENTVILLE_BOOT_TIME: String(boot) });
    const patched = await engine.request(`/api/overrides/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ important: true, color: "red" }),
    });
    expect(patched.status).toBe(200);
    // A scan with the mark records what was running.
    await expect
      .poll(async () => (await engine.agents()).agents.find((a) => a.id === id)?.important, {
        timeout: 10_000,
      })
      .toBe(true);

    // The crash: every process is gone and the machine has a new boot.
    NodeFS.rmSync(NodePath.join(home.claude, "sessions"), { recursive: true, force: true });
    engine = await home.start({ AGENTVILLE_BOOT_TIME: String(boot + 86_400_000) });
    const after = (await engine.agents()).agents.find((a) => a.id === id);
    expect(after).toMatchObject({ important: true, color: "red" });
    await expect
      .poll(async () => (await engine.agents()).fleet.restore?.sessions, { timeout: 10_000 })
      .toBe(1);
    const restore = (await (await engine.request("/api/restore")).json()) as {
      sessions: ReadonlyArray<{ id: string }>;
    };
    // Terminal sessions are only chosen for restore when crowned or Important.
    expect(restore.sessions.map((s) => s.id)).toEqual([id]);
  }, 60_000);
});
