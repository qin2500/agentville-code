/**
 * Automatic and manual account switching, end to end: the browser's calls, this server's proxy, and
 * a real vendored engine whose Anthropic API, Claude home, network and clock are fakes.
 */
import { describe, expect, it } from "@effect/vitest";

import {
  DAY,
  HOUR,
  isWindows,
  MINUTE,
  POOL_TOKEN,
  type SavedAccount,
  type Scenario,
  SECRET_MARK,
} from "./engineHarness.ts";
import { withScenario } from "./scenarioProxy.ts";

const JOBS = ["aaaa0001", "aaaa0002"];

/** A switch made by hand: the preview's confirmation, then the switch. */
const switchByHand = async (s: Scenario, to: string) => {
  const { confirm } = await s.call("GET", "/account");
  return s.during(s.call("POST", "/account/switch", { to, confirm }));
};
/** Starts on the pool, saves the accounts, and moves to the first one, keeping the pool to fall back on. */
const leavePoolFor = async (s: Scenario, ...keys: ReadonlyArray<string>) => {
  const saved = await s.saveAccounts(...keys);
  await switchByHand(s, saved[keys[0]!]!.id);
  return saved;
};
const profile = async (s: Scenario) => (await s.call("GET", "/account")).profile as string;
const autoSwitches = (s: Scenario) =>
  s.auditLog("switch").filter((entry) => entry.auto === true && !entry.restored);
/** Lets the engine run for `ms` of its own time, giving it real time to finish each minute's work. */
const letRun = async (s: Scenario, ms: number) => {
  const end = s.now() + ms;
  await s.until("the time to pass", () => s.now() >= end, { step: 30_000, within: ms + HOUR });
};
const idOf = (saved: Record<string, SavedAccount>, key: string) => saved[key]!.id;

describe.skipIf(isWindows)("account switching through the proxy", () => {
  it("strips the pool's settings and model names on the way out and puts them back [parity:F8]", () =>
    withScenario({ onPool: true, jobs: JOBS, accounts: { A: {} } }, async (s) => {
      await s.call("POST", "/autoswitch", { enabled: false }); // only the switches below
      const poolSettings = s.settings();
      const saved = await leavePoolFor(s, "A");

      expect(await profile(s)).toBe("personal");
      expect(s.signedInAs()).toBe("A");
      const personal = JSON.stringify(s.settings());
      expect(personal).not.toContain(POOL_TOKEN);
      expect(personal).not.toContain("gateway.example");
      expect(personal).not.toContain("cc/");
      expect(s.settings().env.KEEP_ME).toBe("yes");
      for (const id of JOBS) {
        expect(JSON.stringify(s.job(id).state())).not.toContain("cc/");
        expect(s.job(id).state().respawnFlags).toContain("--model");
      }
      // The settings changed, so both jobs had to restart to leave the gateway.
      expect(s.claudeRuns("respawn").map((args) => args[1])).toEqual(JOBS);

      await switchByHand(s, "pool");
      expect(await profile(s)).toBe("pool");
      expect(s.settings()).toEqual(poolSettings);
      for (const id of JOBS) expect(s.job(id).state().respawnFlags).toContain("cc/claude-opus-5-5");
      expect(idOf(saved, "A")).toBeTruthy();
      expect(JSON.stringify(await s.call("GET", "/account"))).not.toContain(SECRET_MARK);
    }));

  it("leaves at 99% for the account whose week resets soonest, without waiting for a reset [parity:F9]", () =>
    withScenario(
      {
        accounts: {
          A: { five: 60 },
          roomy: { week: 5 },
          soonest: { week: 50 },
          cramped: { week: 85 },
        },
      },
      async (s) => {
        s.accounts.soonest!.weekResetsAt = s.now() + 30 * HOUR; // within 36 h
        s.accounts.cramped!.weekResetsAt = s.now() + 12 * HOUR; // sooner still, but under 20% left
        const saved = await s.saveAccounts("A", "roomy", "soonest", "cramped");
        s.accounts.A!.five = 99;
        s.accounts.A!.fiveResetsAt = s.now() + 10 * MINUTE; // no reason to stay

        const [entry] = await s.until(
          "A to be left",
          () => autoSwitches(s).length > 0 && autoSwitches(s),
          { within: 5 * MINUTE },
        );
        expect(s.signedInAs()).toBe("soonest");
        expect(entry).toMatchObject({ account: idOf(saved, "soonest"), verified: true });
        const { autoSwitch } = await s.call("GET", "/spend?minutes=60");
        expect(autoSwitch.last).toMatchObject({
          why: "five_hour",
          fromLabel: "A",
          toLabel: "soonest",
        });
      },
    ));

  it("leaves early when the window is about to fill at the current pace [parity:F9] [parity:F23]", () =>
    withScenario({ accounts: { first: {}, A: { five: 10 }, B: { week: 30 } } }, async (s) => {
      await s.saveAccounts("first", "A", "B");
      // Early exits are for accounts the engine chose itself: let it choose A.
      s.accounts.first!.five = 100;
      await s.until("A to be chosen", () => s.signedInAs() === "A", { within: 5 * MINUTE });
      await letRun(s, 20 * MINUTE); // past the pause after a switch

      const start = s.now();
      let last = 0;
      let projection: Record<string, any> | null = null;
      await s.until(
        "A to be left",
        async () => {
          if (s.signedInAs() !== "A") return true;
          last = 10 + ((s.now() - start) / MINUTE) * 4; // 4% a minute
          s.accounts.A!.five = last;
          const spend = await s.call("GET", "/spend?minutes=60");
          if (spend.projection?.fiveHour?.state === "runsOut") projection = spend.projection;
          return false;
        },
        { within: 40 * MINUTE },
      );
      expect(last).toBeGreaterThan(70);
      expect(last).toBeLessThan(95); // before the wall, not at it
      expect(s.signedInAs()).toBe("B");
      const { autoSwitch } = await s.call("GET", "/spend?minutes=60");
      expect(autoSwitch.last.why).toBe("projected");

      // What the top bar showed on the way: the 5-hour window runs out first, and B is next.
      expect(projection).not.toBeNull();
      expect(projection!.fiveHour.at).toBeGreaterThan(start);
      expect(projection!.fiveHour.at).toBeLessThan(s.accounts.A!.fiveResetsAt);
      expect(projection!.binding).toMatchObject({ state: "runsOut" });
      expect(projection!.next).toMatchObject({ label: "B" });
    }));

  it("does nothing at all while the toggle is off, and switches once it is on [parity:F9]", () =>
    withScenario({ onPool: true, accounts: { A: {}, B: {} } }, async (s) => {
      await leavePoolFor(s, "A", "B");
      await s.call("POST", "/autoswitch", { enabled: false });
      s.accounts.A!.five = 100;
      s.job("aaaa0001").hitLimit();
      await letRun(s, 30 * MINUTE);
      expect(s.signedInAs()).toBe("A");
      expect(await profile(s)).toBe("personal");
      expect(autoSwitches(s)).toEqual([]);

      await s.call("POST", "/autoswitch", { enabled: true });
      await s.until("A to be left", () => s.signedInAs() === "B", { within: 5 * MINUTE });
    }));

  it("backs off after a failed switch instead of trying every minute, then goes [parity:F9]", () =>
    withScenario({ accounts: { A: {}, B: {} } }, async (s) => {
      await s.saveAccounts("A", "B");
      // Every login B has is refused, so a switch to it cannot be confirmed.
      s.accounts.A!.five = 100;
      s.accounts.B!.refuseLogin = true;
      await letRun(s, 10 * MINUTE);
      const tried = s.auditLog("switch").length;
      expect(s.signedInAs()).toBe("A");
      expect(tried).toBeGreaterThan(0);
      expect(tried).toBeLessThan(5);

      s.accounts.B!.refuseLogin = false;
      await s.until("B to be used", () => s.signedInAs() === "B", { within: 40 * MINUTE });
    }));

  it("comes back to the account that expires first once its window resets [parity:F10]", () =>
    withScenario({ accounts: { early: { week: 30 }, late: { week: 30 } } }, async (s) => {
      s.accounts.early!.weekResetsAt = s.now() + 1 * DAY;
      s.accounts.early!.fiveResetsAt = s.now() + 2 * HOUR;
      await s.saveAccounts("early", "late");
      s.accounts.early!.five = 100;
      await s.until("early to be left", () => s.signedInAs() === "late", { within: 5 * MINUTE });
      const left = s.now();
      await s.until("early to be used again", () => s.signedInAs() === "early", {
        step: MINUTE,
        within: 10 * HOUR,
      });
      expect(s.now()).toBeGreaterThan(s.accounts.early!.fiveResetsAt);
      expect(s.now() - left).toBeGreaterThan(HOUR);
      const { autoSwitch } = await s.call("GET", "/spend?minutes=60");
      expect(autoSwitch.last).toMatchObject({ why: "rebalance", toLabel: "early" });
    }));

  it("never moves off an account picked by hand until it is really out [parity:F10]", () =>
    withScenario({ accounts: { early: { week: 30 }, late: { week: 30 } } }, async (s) => {
      s.accounts.early!.weekResetsAt = s.now() + 1 * DAY;
      const saved = await s.saveAccounts("early", "late");
      await switchByHand(s, idOf(saved, "late"));
      expect(s.signedInAs()).toBe("late");
      await letRun(s, 2 * HOUR);
      expect(s.signedInAs()).toBe("late");
      s.accounts.late!.five = 96; // enough to leave an automatic pick, not this one
      await letRun(s, 10 * MINUTE);
      expect(s.signedInAs()).toBe("late");
      s.accounts.late!.five = 99;
      await s.until("late to be left", () => s.signedInAs() === "early", { within: 5 * MINUTE });
    }));

  it("uses the pool only when every account is out, and leaves it at 40% room [parity:F11]", () =>
    withScenario({ onPool: true, accounts: { A: {}, B: {} } }, async (s) => {
      await leavePoolFor(s, "A", "B");
      s.accounts.A!.five = 100;
      await s.until("B to be used", () => s.signedInAs() === "B", { within: 5 * MINUTE });
      expect(await profile(s)).toBe("personal"); // an account had room: no pool

      s.accounts.B!.five = 100;
      await s.until("the pool", async () => (await profile(s)) === "pool", { within: 30 * MINUTE });

      s.accounts.A!.five = 65; // 35% room is not enough to come back
      await letRun(s, 20 * MINUTE);
      expect(await profile(s)).toBe("pool");
      s.accounts.A!.five = 55; // 45% is
      await s.until("A to be used", async () => (await profile(s)) === "personal", {
        within: 40 * MINUTE,
      });
      expect(s.signedInAs()).toBe("A");
      expect(JSON.stringify(s.settings())).not.toContain("cc/");
    }));
});
