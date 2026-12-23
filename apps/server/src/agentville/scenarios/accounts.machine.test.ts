/**
 * The account rules that depend on the machine: company seats, the work Wi-Fi, the VPN and stuck
 * name lookups, plus the logs and signals other tools read. The network, VPN, `sudo` and Keychain are
 * fakes (systemTools.mjs); the last step on a real Mac is written in the parity notes.
 */
// oxlint-disable effecttsgo/node-builtin-import -- runs the engine's own usage-fit tool on the scenario's data.
import { describe, expect, it } from "@effect/vitest";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  HOUR,
  isWindows,
  MINUTE,
  SECRET_MARK,
  type Scenario,
  UPSTREAM_DIR,
} from "./engineHarness.ts";
import { withScenario } from "./scenarioProxy.ts";

const ONE = "aaaa0001";
const PERSON = "99999999-1111-4111-8111-999999999999";
const HOME_ORG = { uuid: "aaaa1111-1111-4111-8111-111111111111", name: "Home", type: "claude_max" };
const WORK_ORG = {
  uuid: "bbbb2222-1111-4111-8111-111111111111",
  name: "Work",
  type: "claude_team",
};
const OFFICE = "aa:bb:cc:00:11:22";
const letRun = async (s: Scenario, ms: number) => {
  const end = s.now() + ms;
  await s.until("the time to pass", () => s.now() >= end, { within: ms + HOUR });
};
const switchByHand = async (s: Scenario, to: string) => {
  await s.advance(MINUTE); // the engine takes at most 3 switches a minute
  const { confirm } = await s.call("GET", "/account");
  return s.during(s.call("POST", "/account/switch", { to, confirm }));
};
const profile = async (s: Scenario) => (await s.call("GET", "/account")).profile as string;
const refusal = async (call: Promise<unknown>) => {
  const error = await call.then(
    () => null,
    (cause: unknown) => cause as Error,
  );
  expect(error).not.toBeNull();
  return error!.message;
};

describe.skipIf(isWindows)("account rules of this Mac, through the proxy", () => {
  /** One login with two seats: a personal plan, and a company one with extra usage off. */
  const seats = {
    home: { uuid: PERSON, org: HOME_ORG },
    other: {},
    work: { uuid: PERSON, org: WORK_ORG, extraUsage: { is_enabled: false } },
  };

  it("keeps the company seat for last, leaves it at 90%, and gets off it when Agentville quits [parity:F14]", () =>
    withScenario({ accounts: seats, jobs: [ONE] }, async (s) => {
      const saved = await s.saveAccounts("home", "other", "work");
      expect(saved.home!.id).not.toBe(saved.work!.id); // one login, two seats

      s.accounts.home!.five = 100;
      await s.until("the other personal account", () => s.signedInAs() === "other", {
        within: 5 * MINUTE,
      });
      s.accounts.other!.five = 100;
      s.accounts.other!.fiveResetsAt = s.now() + 4 * HOUR;
      s.accounts.home!.fiveResetsAt = s.now() + 4 * HOUR;
      await s.until("the company seat", () => s.signedInAs() === "work", { within: 30 * MINUTE });

      s.accounts.work!.five = 89;
      await letRun(s, 3 * MINUTE);
      expect(s.signedInAs()).toBe("work");
      s.accounts.work!.five = 90;
      await s.until("the seat to be left", () => s.signedInAs() !== "work", {
        within: 5 * MINUTE,
      });

      // Back on it, then the engine quits: nothing would watch it, so it must not stay signed in.
      s.accounts.work!.five = 10;
      await s.until("the company seat again", () => s.signedInAs() === "work", {
        within: 60 * MINUTE,
      });
      await s.quit();
      expect(s.signedInAs()).not.toBe("work");
    }));

  it("never uses a company seat that could cost extra [parity:F14]", () =>
    withScenario(
      { accounts: { ...seats, work: { ...seats.work, extraUsage: { is_enabled: true } } } },
      async (s) => {
        const saved = await s.saveAccounts("home", "other", "work");
        expect(await refusal(switchByHand(s, saved.work!.id))).toContain("company seat");
        s.accounts.home!.five = 100;
        s.accounts.other!.five = 100;
        await letRun(s, 30 * MINUTE);
        expect(s.signedInAs()).not.toBe("work");
      },
    ));

  it("leaves a quarantine account on the work Wi-Fi at once and refuses to go back there [parity:F15]", () =>
    withScenario({ accounts: { regular: {}, guarded: {} } }, async (s) => {
      const saved = await s.saveAccounts("guarded", "regular");
      await s.call("PATCH", `/accounts/${saved.guarded!.id}`, { quarantine: true });
      s.setWorld((world) => (world.network.mac = OFFICE));
      const marked = await s.call("POST", "/network/work", { work: true });
      expect(marked.current).toMatchObject({ id: `gw:${OFFICE}`, work: true });

      // Within seconds: the rule is checked every 10 s, not at the next usage reading.
      await s.until("the regular account", () => s.signedInAs() === "regular", {
        step: 5_000,
        within: MINUTE,
      });
      expect(await refusal(switchByHand(s, saved.guarded!.id))).toContain("work Wi-Fi");

      // At home it is allowed again, and preferred.
      s.setWorld((world) => (world.network.mac = "0a:1b:2c:3d:4e:5f"));
      expect((await s.call("GET", "/network")).current.work).toBe(false);
      await s.until("the quarantine account", () => s.signedInAs() === "guarded", {
        within: 30 * MINUTE,
      });
      expect(s.systemRuns("arp").length).toBeGreaterThan(0);
    }));

  it("answers GREEN, AMBER or RED for outside workers [parity:F24]", () =>
    withScenario(
      {
        accounts: { A: {}, B: { five: 95 } },
        jobs: [ONE],
        data: { "gate-roles.json": ["Agent*"] },
      },
      async (s) => {
        await s.saveAccounts("A", "B");
        await s.advance(2 * MINUTE);
        const pressure = () => s.call("GET", "/pool-pressure");
        expect(await pressure()).toMatchObject({ level: "GREEN", reasons: [] });

        s.accounts.A!.five = 75; // 25% room is the best there is
        await s.until("AMBER", async () => (await pressure()).level === "AMBER");
        expect((await pressure()).reasons).toEqual(["room_below_30"]);

        s.accounts.A!.five = 20;
        await s.until("GREEN", async () => (await pressure()).level === "GREEN");
        s.job(ONE).hitLimit(); // a gate role stopped on the limit
        await s.until("RED", async () => (await pressure()).level === "RED");
        const red = await pressure();
        expect(red.reasons).toContain("gate_limit_stop");
        expect(s.dataFile("pool-pressure.json").level).toBe("RED");
        expect(JSON.stringify(red)).not.toMatch(/@|1111-4111/); // no emails or account ids
      },
    ));

  it("logs tokens next to usage readings, and the fit tool reads them back [parity:F26]", () =>
    withScenario({ accounts: { A: { five: 0 } }, jobs: [ONE] }, async (s) => {
      const saved = await s.saveAccounts("A");
      s.accounts.A!.fiveResetsAt = s.now() + 5 * HOUR;
      // An hour and a half in which 1M output tokens cost 20% of the window.
      let used = 0;
      for (let i = 0; i < 18; i++) {
        const tokens = 20_000 + (i % 7) * 10_000;
        s.job(ONE).write({
          type: "assistant",
          requestId: `req_${i}`,
          message: {
            id: `msg_${i}`,
            model: "claude-opus-5-5",
            content: [{ type: "text", text: "secret words" }],
            usage: { input_tokens: 0, output_tokens: tokens },
          },
        });
        used += (tokens / 1e6) * 20;
        await s.advance(MINUTE);
        s.accounts.A!.five = used;
        await s.advance(4 * MINUTE);
      }
      const folder = NodePath.join(s.dataDir, "research");
      const files = NodeFS.readdirSync(folder);
      expect(files.some((file) => /^tokens-\d{4}-\d{2}\.jsonl$/.test(file))).toBe(true);
      expect(files.some((file) => /^usage-\d{4}-\d{2}\.jsonl$/.test(file))).toBe(true);
      const all = files.map((file) => NodeFS.readFileSync(NodePath.join(folder, file), "utf8"));
      expect(all.join("")).not.toMatch(/secret words|@example/);
      expect(all.join("")).not.toContain(SECRET_MARK);

      const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(process.execPath, [
        NodePath.join(UPSTREAM_DIR, "tools/usage-fit.mjs"),
        "--data",
        s.dataDir,
        "--gap",
        "20",
        "--account",
        saved.A!.id,
      ]);
      const weight = Number(/^output\s+\S+\s+(\S+)/m.exec(stdout)?.[1]);
      // It counts only whole 5-minute buckets inside each interval, so short gaps read a little high.
      expect(weight).toBeGreaterThan(15);
      expect(weight).toBeLessThan(35);
    }));

  it("writes every switch, Undo and changed login to the account log, without secrets [parity:F28]", () =>
    withScenario({ keychain: true, accounts: { A: {}, B: {} }, jobs: [ONE] }, async (s) => {
      const saved = await s.saveAccounts("A", "B");
      const switched = await switchByHand(s, saved.B!.id);
      expect(switched).toMatchObject({ verified: true, restored: false });
      expect(s.signedInAs()).toBe("B");
      expect(s.auditLog("switch").at(-1)).toMatchObject({
        from: "personal",
        to: "personal",
        account: saved.B!.id,
        auto: false,
        verified: true,
      });

      // Someone signs in elsewhere, behind Agentville's back: noticed at the next switch, once.
      s.signIn("A");
      await switchByHand(s, saved.B!.id);
      expect(s.auditLog("drift")).toEqual([
        expect.objectContaining({ expected: saved.B!.id, live: saved.A!.id }),
      ]);

      await s.during(s.call("POST", "/account/undo", {}));
      expect(s.signedInAs()).toBe("A");
      expect(s.auditLog().at(-1)).toMatchObject({ action: "undo", profile: "personal" });

      const log = NodeFS.readFileSync(NodePath.join(s.dataDir, "account-log.jsonl"), "utf8");
      expect(log).not.toContain(SECRET_MARK);
      expect(log).not.toContain("@example");
      expect(s.systemRuns("security").length).toBeGreaterThan(0); // it went through the Keychain
      expect(s.output()).not.toContain(SECRET_MARK);
    }));

  it("sets up the VPN helper once, then turns the VPN off on the pool and on again off it [parity:F27]", () =>
    withScenario({ onPool: true, vpnInstalled: true, accounts: { A: {} } }, async (s) => {
      const { A } = await s.saveAccounts("A");
      await s.call("POST", "/autoswitch", { enabled: false }); // only the switches below
      const vpn = () => s.call("GET", "/vpn");
      expect(await vpn()).toMatchObject({ supported: true, app: "nordvpn", enabled: false });
      await switchByHand(s, A!.id);

      await s.call("POST", "/vpn/setup", {});
      await s.until(
        "the wait for permission",
        async () => (await vpn()).setup.state === "waiting-permission",
      );
      s.setWorld((world) => (world.vpn.trusted = true)); // the switch in System Settings
      await s.until("the end of setup", async () => (await vpn()).setup.state === "done");
      expect(await vpn()).toMatchObject({
        enabled: true,
        tunnel: "up",
        helper: { trusted: true },
      });

      await switchByHand(s, "pool");
      expect(s.world().vpn.tunnel).toBe("down");
      expect(await vpn()).toMatchObject({
        tunnel: "down",
        onPool: true,
        last: { action: "disconnect", ok: true },
      });
      await switchByHand(s, A!.id);
      expect(s.world().vpn.tunnel).toBe("up");

      // A VPN that will not disconnect is reported, and never holds up the switch.
      s.setWorld((world) => (world.vpn.stuck = true));
      await switchByHand(s, "pool");
      expect(await profile(s)).toBe("pool");
      expect((await vpn()).last).toMatchObject({ action: "disconnect", ok: false });

      await s.call("POST", "/vpn/enabled", { enabled: false });
      s.setWorld((world) => (world.vpn.stuck = false));
      await switchByHand(s, A!.id);
      await switchByHand(s, "pool");
      expect(s.world().vpn.tunnel).toBe("up"); // off means off
    }));

  it("clears stuck name lookups, only when the rest of the internet answers and it is allowed to [parity:F29]", () =>
    withScenario({ accounts: { A: {} } }, async (s) => {
      const warnings = async () =>
        ((await s.call("GET", "/agents")).warnings as Array<string>).join();
      const flushes = () => s.systemRuns("sudo").length;

      // No internet at all: clearing would not help.
      s.setWorld((world) => (world.dns.offline = true));
      await letRun(s, 5 * MINUTE);
      expect(flushes()).toBe(0);

      s.setWorld((world) => {
        world.dns.offline = false;
        world.dns.failing = ["api.anthropic.com"];
      });
      await s.until("a try", () => flushes() > 0, { within: 5 * MINUTE });
      await s.until("the warning", async () =>
        (await warnings()).includes("sudo bash tools/dns-heal-setup.sh"),
      );
      const tried = flushes();
      await letRun(s, 5 * MINUTE);
      expect(flushes()).toBe(tried); // at most once in 10 minutes

      s.setWorld((world) => (world.dns.sudoAllowed = true)); // the one-time setup was run
      await s.until("the lookups to work", () => s.world().dns.failing.length === 0, {
        within: 15 * MINUTE,
      });
      expect(
        s
          .systemRuns("sudo")
          .slice(-2)
          .map((args) => args.slice(1)),
      ).toEqual([
        ["-n", "/usr/bin/dscacheutil", "-flushcache"],
        ["-n", "/usr/bin/killall", "-HUP", "mDNSResponder"],
      ]);
      await s.until("the warning to go", async () => (await warnings()) === "");
    }));
});
