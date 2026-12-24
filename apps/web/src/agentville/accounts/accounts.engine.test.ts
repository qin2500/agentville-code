/**
 * Fake-backend integration tests for the accounts API against the vendored Agentville engine,
 * fake Claude home (`makeAccountHome`), and fake Anthropic OAuth API (`fakeAnthropic`).
 * Never touches real accounts, the macOS Keychain, `~/.claude`, `~/.config/agentville`, or port 5275.
 */
// oxlint-disable effecttsgo/node-builtin-import -- spawns the local vendored engine in a temp dir for fake-backend integration tests.
import { createAccountsApi } from "@t3tools/agentville-client";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { resetSummary } from "./logic";

const UPSTREAM_DIR = NodePath.resolve(
  import.meta.dirname,
  "../../../../../packages/agentville-engine/upstream",
);

// Account switching is not supported on Windows (the legacy spec skips it too).
const isWindows = NodeOS.type() === "Windows_NT";

interface AccountHomeFixture {
  readonly env: Record<string, string>;
  readonly home: string;
  readonly log: string;
  readonly files: { readonly settings: string };
  readonly TOKEN: string;
}

interface FakeAnthropicFixture {
  readonly env: Record<string, string>;
  readonly cred: (key: string, opts?: { expiresAt?: number; subscriptionType?: string }) => string;
  readonly close: () => Promise<void>;
}

const getFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as NodeNet.AddressInfo;
      server.close(() => resolve(address.port));
    });
    server.on("error", reject);
  });

function awaitEngineReady(child: NodeChildProcess.ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const onStdout = (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.includes("Agentville running at ")) {
        cleanup();
        resolve();
      }
    };
    const onStderr = (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`Engine exited early with code ${code}: ${stderr.trim()}`));
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      child.stdout?.off("data", onStdout);
      child.stderr?.off("data", onStderr);
      child.off("exit", onExit);
      child.off("error", onError);
    };
    child.stdout?.on("data", onStdout);
    child.stderr?.on("data", onStderr);
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

async function startFakeEngine(extraEnv: Record<string, string> = {}) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-acct-test-"));
  const { makeAccountHome } = (await import(
    NodePath.join(UPSTREAM_DIR, "test/fixtures/account-home.mjs")
  )) as { makeAccountHome: (dir: string) => AccountHomeFixture };

  const home = makeAccountHome(root);
  // The fixture's first job is mid-turn, which a switch queues until its turn ends. Settle it so
  // both running jobs restart inside the switch and the results are deterministic.
  const jobFile = NodePath.join(home.home, "jobs", "aaaa0001", "state.json");
  const job = JSON.parse(NodeFS.readFileSync(jobFile, "utf8")) as Record<string, unknown>;
  NodeFS.writeFileSync(jobFile, JSON.stringify({ ...job, state: "blocked", tempo: "blocked" }));
  const port = await getFreePort();
  const dataDir = NodePath.join(root, "data");
  const fakeUserHome = NodePath.join(root, "user-home");
  NodeFS.mkdirSync(fakeUserHome, { recursive: true });

  const cliPath = NodePath.join(UPSTREAM_DIR, "server/cli.mjs");
  const engine = NodeChildProcess.spawn(process.execPath, [cliPath], {
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: fakeUserHome,
      AGENTVILLE_PORT: String(port),
      AGENTVILLE_DATA_DIR: dataDir,
      AGENTVILLE_HEADLESS: "1",
      AGENTVILLE_UPDATE_CHECK: "0",
      AGENTVILLE_OPEN_DISABLED: "1",
      ...home.env,
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  await awaitEngineReady(engine);

  const api = createAccountsApi({
    baseUrl: `${baseUrl}/api`,
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("origin", baseUrl);
      return globalThis.fetch(input, { ...init, headers });
    },
  });

  const respawns = () =>
    NodeFS.existsSync(home.log)
      ? NodeFS.readFileSync(home.log, "utf8")
          .split("\n")
          .filter((line) => line.includes('"respawn"'))
      : [];

  const stop = async () => {
    const enginePid = engine.pid;
    if (enginePid && engine.exitCode === null) {
      await new Promise<void>((resolve) => {
        engine.once("exit", () => resolve());
        try {
          process.kill(enginePid, "SIGTERM");
        } catch {
          resolve();
        }
      });
    }
    NodeFS.rmSync(root, { recursive: true, force: true });
  };

  return { root, home, baseUrl, api, respawns, stop };
}

describe("accounts engine integration (fake home + fake Anthropic)", () => {
  it.skipIf(isWindows)(
    "switches pool -> personal and back via Undo without leaking secrets [parity:F6] [parity:F7]",
    async () => {
      const s = await startFakeEngine({ FAKE_REPLY: "ok" });
      try {
        const list = await s.api.listAccounts();
        expect(list.ok).toBe(true);
        if (!list.ok) return;
        expect(list.data.active).toBe("pool");

        const status = await s.api.getStatus();
        expect(status.ok).toBe(true);
        if (!status.ok) return;
        expect(status.data.profile).toBe("pool");
        expect(status.data.plan?.jobs.map((j) => j.id).sort()).toEqual(["aaaa0001", "aaaa0002"]);
        expect(s.respawns()).toHaveLength(0);

        const switched = await s.api.switchAccount("personal", status.data.confirm);
        expect(switched.ok).toBe(true);
        if (!switched.ok) return;
        expect(switched.data.restored).toBe(false);
        expect(switched.data.results.filter((r) => r.status === "respawned")).toHaveLength(2);
        expect(s.respawns()).toHaveLength(2);

        const serialized = JSON.stringify({
          list: list.data,
          status: status.data,
          switched: switched.data,
        });
        for (const secret of [s.home.TOKEN, "gateway.example", "ANTHROPIC_"]) {
          expect(serialized).not.toContain(secret);
        }

        const undone = await s.api.undoSwitch();
        expect(undone.ok).toBe(true);
        if (!undone.ok) return;
        expect(undone.data.profile).toBe("pool");
        expect(NodeFS.readFileSync(s.home.files.settings, "utf8")).toContain(s.home.TOKEN);
      } finally {
        await s.stop();
      }
    },
  );

  it.skipIf(isWindows)(
    "saves accounts, reads usage + free resets, renames, quarantines on work Wi-Fi, and switches [parity:F1] [parity:F2] [parity:F3] [parity:F4] [parity:F5] [parity:F16]",
    async () => {
      const { fakeAnthropic, TOKEN_MARK } = (await import(
        NodePath.join(UPSTREAM_DIR, "test/fixtures/fake-anthropic.mjs")
      )) as {
        fakeAnthropic: (accounts: Record<string, unknown>) => Promise<FakeAnthropicFixture>;
        TOKEN_MARK: string;
      };

      const fixedNow = new Date(2030, 11, 22, 13, 5).getTime();
      const endsAtIso = new Date(2030, 11, 25, 23, 59).toISOString();
      const anthropic = await fakeAnthropic({
        A: {
          email: "work@example.com",
          five: 12,
          week: 40,
          cedar: {
            eligible: true,
            at_limit: false,
            grants: [
              {
                id: "gift-1",
                type: "full",
                label: "Holiday gift",
                resets_left: 1,
                resets_total: 1,
                usable_now: true,
                use_requires_limit: true,
                ends_at: endsAtIso,
                clears: ["five_hour", "seven_day"],
              },
            ],
          },
        },
        B: { email: "side@example.com", five: 75, week: 93 },
      });

      const s = await startFakeEngine({
        ...anthropic.env,
        FAKE_REPLY: "ok",
        AGENTVILLE_NETWORK_ID: "gw:0a:0b:0c:0d:0e:0f",
      });

      const credFile = NodePath.join(s.home.home, ".credentials.json");
      const signInEnd = new Date(2030, 11, 30).getTime();
      const loginA = JSON.parse(anthropic.cred("A"));
      loginA.claudeAiOauth.refreshTokenExpiresAt = signInEnd;
      const credA = JSON.stringify(loginA);
      const credB = anthropic.cred("B");
      NodeFS.writeFileSync(credFile, credA, { mode: 0o600 });

      try {
        const captured = await s.api.captureLogin();
        expect(captured.ok).toBe(true);
        if (!captured.ok) return;
        expect(captured.data.account.email).toBe("work@example.com");

        const usage1 = await s.api.getUsage(true);
        expect(usage1.ok).toBe(true);
        if (!usage1.ok) return;
        const entryA = usage1.data.accounts.find((u) => u.id === captured.data.account.id);
        expect(entryA?.fiveHour?.used).toBe(12);
        expect(entryA?.weekly?.used).toBe(40);
        const reset = resetSummary(entryA?.resets, fixedNow);
        expect(reset?.pill).toBe("Free reset · until Dec 25");
        expect(reset?.urgent).toBe(false);

        const started = await s.api.addStart();
        expect(started.ok).toBe(true);
        NodeFS.writeFileSync(credFile, credB, { mode: 0o600 });
        const finished = await s.api.addFinish({ label: "Side" });
        expect(finished.ok).toBe(true);
        if (!finished.ok) return;
        expect(finished.data.account.label).toBe("Side");
        expect(NodeFS.readFileSync(credFile, "utf8")).toBe(credA);

        const idB = finished.data.account.id;
        const saved = await s.api.listAccounts();
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.data.accounts.map((a) => [a.id, a.signIn])).toEqual([
          [captured.data.account.id, { by: signInEnd - 3 * 24 * 3_600_000, end: signInEnd }],
          [idB, undefined],
        ]);
        const patched = await s.api.patchAccount(idB, {
          label: "Side job",
          lowPriority: true,
          weeklyReserve: 20,
          quarantine: true,
        });
        expect(patched.ok).toBe(true);

        const netWork = await s.api.markWorkNetwork(true);
        expect(netWork.ok).toBe(true);
        const plan1 = await s.api.getStatus();
        expect(plan1.ok).toBe(true);
        if (!plan1.ok) return;
        const blocked = await s.api.switchAccount(idB, plan1.data.confirm);
        expect(blocked.ok).toBe(false);

        expect((await s.api.patchAccount(idB, { quarantine: false })).ok).toBe(true);
        expect((await s.api.markWorkNetwork(false)).ok).toBe(true);

        const plan2 = await s.api.getStatus();
        expect(plan2.ok).toBe(true);
        if (!plan2.ok) return;
        const switched = await s.api.switchAccount(idB, plan2.data.confirm);
        expect(switched.ok).toBe(true);
        expect(NodeFS.readFileSync(credFile, "utf8")).toBe(credB);

        const removeSignedIn = await s.api.removeAccount(idB);
        expect(removeSignedIn.ok).toBe(false);

        const listAfter = await s.api.listAccounts();
        const usageAfter = await s.api.getUsage(false);
        const dump = JSON.stringify({ listAfter, usageAfter });
        for (const secret of [TOKEN_MARK, s.home.TOKEN, "gateway.example"]) {
          expect(dump).not.toContain(secret);
        }
      } finally {
        await s.stop();
        await anthropic.close();
      }
    },
  );

  it.skipIf(isWindows)(
    "a failed respawn is reported for that job and the switch stands [parity:F6]",
    async () => {
      const s = await startFakeEngine({ FAKE_RESPAWN_FAIL: "1" });
      try {
        const plan = await s.api.getStatus();
        expect(plan.ok).toBe(true);
        if (!plan.ok) return;
        const switched = await s.api.switchAccount("personal", plan.data.confirm);
        expect(switched.ok).toBe(true);
        if (!switched.ok) return;
        // The engine skips past a failed job (upstream test/account-switch.test.mjs); the legacy
        // e2e spec that expected a rollback here predates that.
        expect(switched.data.restored).toBe(false);
        expect(switched.data.results.map((r) => r.status).sort()).toEqual(["failed", "respawned"]);
        expect(s.respawns()).toHaveLength(2);
      } finally {
        await s.stop();
      }
    },
  );

  it.skipIf(isWindows)(
    "adding an account without saving first also saves the old login, with usage [parity:F1] [parity:F2]",
    async () => {
      const { fakeAnthropic } = (await import(
        NodePath.join(UPSTREAM_DIR, "test/fixtures/fake-anthropic.mjs")
      )) as {
        fakeAnthropic: (accounts: Record<string, unknown>) => Promise<FakeAnthropicFixture>;
      };
      const anthropic = await fakeAnthropic({
        A: { email: "work@example.com", five: 12, week: 40 },
      });
      const s = await startFakeEngine({ ...anthropic.env });
      NodeFS.writeFileSync(NodePath.join(s.home.home, ".credentials.json"), anthropic.cred("A"), {
        mode: 0o600,
      });
      try {
        expect((await s.api.addStart()).ok).toBe(true);
        const list = await s.api.listAccounts();
        expect(list.ok).toBe(true);
        if (!list.ok) return;
        expect(list.data.accounts.map((a) => a.email)).toEqual(["work@example.com"]);
        const usage = await s.api.getUsage(false);
        expect(usage.ok && usage.data.accounts[0]?.fiveHour?.used).toBe(12);
        expect((await s.api.addCancel()).ok).toBe(true);
      } finally {
        await s.stop();
        await anthropic.close();
      }
    },
  );

  it.skipIf(isWindows)(
    "refuses a free reset without the UI header and answers it with one [parity:F16]",
    async () => {
      const { fakeAnthropic } = (await import(
        NodePath.join(UPSTREAM_DIR, "test/fixtures/fake-anthropic.mjs")
      )) as {
        fakeAnthropic: (accounts: Record<string, unknown>) => Promise<FakeAnthropicFixture>;
      };
      const anthropic = await fakeAnthropic({
        A: { email: "work@example.com", five: 12, week: 40 },
      });
      const s = await startFakeEngine({ ...anthropic.env });
      NodeFS.writeFileSync(NodePath.join(s.home.home, ".credentials.json"), anthropic.cred("A"), {
        mode: 0o600,
      });
      try {
        const captured = await s.api.captureLogin();
        expect(captured.ok).toBe(true);
        if (!captured.ok) return;
        const id = captured.data.account.id;

        const refused = await s.api.freeReset(id);
        expect(refused.ok ? 200 : refused.error.status).toBe(403);

        // The proxy adds the header for this route; here the test stands in for it.
        const asPage = createAccountsApi({
          baseUrl: `${s.baseUrl}/api`,
          fetch: (input, init) => {
            const headers = new Headers(init?.headers);
            headers.set("origin", s.baseUrl);
            headers.set("x-agentville-ui", "1");
            return globalThis.fetch(input, { ...init, headers });
          },
        });
        const answered = await asPage.freeReset(id);
        expect(answered.ok).toBe(true);
        if (!answered.ok) return;
        // This fake account holds no grant, so nothing is spent.
        expect(answered.data.message.length).toBeGreaterThan(0);
        expect(answered.data.outcome).not.toBe("reset");
      } finally {
        await s.stop();
        await anthropic.close();
      }
    },
  );
});
