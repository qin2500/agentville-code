/**
 * What happens to the agents when usage runs out and comes back, end to end: "continue" after a
 * switch, the restart of a job on a stale login, the usage pause, killed sub-agents, compaction, and
 * the feeds other tools read. Same world as accounts.switching.test.ts.
 */
// oxlint-disable effecttsgo/node-builtin-import -- writes a sub-agent transcript and a fake `recompact` into the scenario folder.
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { HOUR, isWindows, LIMIT_TEXT, MINUTE, type Scenario } from "./engineHarness.ts";
import { withScenario } from "./scenarioProxy.ts";

const [ONE, TWO] = ["aaaa0001", "aaaa0002"] as const;
const RESUME = "Agentville: usage is back. Continue where you left off.";
const texts = (s: Scenario, id: string) => s.job(id).messages.map((message) => message.text);
const letRun = async (s: Scenario, ms: number) => {
  const end = s.now() + ms;
  await s.until("the time to pass", () => s.now() >= end, { within: ms + HOUR });
};
const switchedTo = (s: Scenario, key: string) =>
  s.until(
    `${key} to be used`,
    () => s.signedInAs() === key && s.auditLog("switch").some((entry) => entry.auto),
    { within: 5 * MINUTE },
  );

describe.skipIf(isWindows)("running out of usage, through the proxy", () => {
  it("tells a stopped agent to continue after a switch, and restarts it if it stops again [parity:F17]", () =>
    withScenario({ accounts: { A: {}, B: {} }, jobs: [ONE, TWO] }, async (s) => {
      await s.saveAccounts("A", "B");
      // Past the first reading, seconds after the start: it may work with the agents as they were just before the stop.
      await letRun(s, 2 * MINUTE);
      s.job(ONE).hitLimit();
      s.accounts.A!.five = 100;
      await switchedTo(s, "B");
      await s.until("the first continue", () => texts(s, ONE).length === 1);
      expect(texts(s, ONE)).toEqual(["continue"]);
      // Not before Claude's credential cache has let go of the old login.
      expect(s.job(ONE).messages[0]!.at - s.auditLog("switch")[0]!.at).toBeGreaterThan(15_000);
      expect(s.claudeRuns("respawn")).toEqual([]);
      expect(texts(s, TWO)).toEqual([]); // it never stopped

      // It stops on the limit again although B has room: it still holds the old login. That switch's
      // one "continue" is spent, so it is restarted.
      await s.advance(20_000);
      s.job(ONE).hitLimit();
      await s.until("the restart", () => s.claudeRuns("respawn").length === 1);
      expect(s.claudeRuns("respawn")).toEqual([["respawn", ONE]]);
      expect(s.auditLog("stale-respawn")).toHaveLength(1);
      await letRun(s, 10 * MINUTE);
      expect(s.claudeRuns("respawn")).toHaveLength(1);
      expect(s.signedInAs()).toBe("B");
    }));

  it("leaves a dead login although it has room, and continues the agents it stopped once [parity:F9] [parity:F17]", () =>
    withScenario({ accounts: { A: {}, B: {} }, jobs: [ONE, TWO] }, async (s) => {
      await s.saveAccounts("A", "B");
      await letRun(s, 2 * MINUTE);
      expect(s.signedInAs()).toBe("A");

      s.accounts.A!.status = 401;
      s.job(ONE).loginRefused();
      await switchedTo(s, "B");
      const [switched] = s.auditLog("switch").filter((entry) => entry.auto);
      expect(switched).toMatchObject({ restored: false, why: { reason: "login_expired" } });
      await s.until("the continue", () => texts(s, ONE).length === 1);
      expect(texts(s, ONE)).toEqual(["continue"]);
      // Not before Claude's credential cache has let go of the dead login.
      expect(s.job(ONE).messages[0]!.at - switched!.at).toBeGreaterThan(15_000);

      s.job(ONE).idle();
      await letRun(s, 20 * MINUTE);
      expect(texts(s, ONE)).toHaveLength(1);
      expect(texts(s, TWO)).toEqual([]); // it never stopped
      expect(s.claudeRuns("respawn")).toEqual([]);
      expect(s.signedInAs()).toBe("B");
    }));

  it("stays on an account that answers 403: that is not a dead login [parity:F9]", () =>
    withScenario({ accounts: { A: {}, B: {} }, jobs: [ONE] }, async (s) => {
      await s.saveAccounts("A", "B");
      s.accounts.A!.status = 403;
      await letRun(s, 15 * MINUTE);
      expect(s.signedInAs()).toBe("A");
      expect(s.auditLog("switch").filter((entry) => entry.auto)).toEqual([]);
      expect(texts(s, ONE)).toEqual([]);
    }));

  it("continues an agent left stopped on the limit once its account has room again [parity:F18] [parity:F25]", () =>
    withScenario({ accounts: { A: {} }, jobs: [ONE, TWO] }, async (s) => {
      await s.saveAccounts("A");
      // No switch and no pause will notice this one, so only the safety net can.
      await s.call("POST", "/autoswitch", { enabled: false });
      s.accounts.A!.five = 100;
      s.accounts.A!.fiveResetsAt = s.now() + 40 * MINUTE;
      s.job(ONE).hitLimit();
      await letRun(s, 30 * MINUTE);
      expect(texts(s, ONE)).toEqual([]); // nothing to go on with yet

      await s.until("the continue", () => texts(s, ONE).length === 1, { within: 40 * MINUTE });
      expect(texts(s, ONE)).toEqual([RESUME]);
      expect(s.now()).toBeGreaterThan(s.accounts.A!.fiveResetsAt);
      const { entries } = await s.call("GET", "/acted-stops");
      expect(entries).toContainEqual(
        expect.objectContaining({ jobId: ONE, action: "continue", source: "limit-resume" }),
      );

      s.job(ONE).idle();
      await letRun(s, HOUR);
      expect(texts(s, ONE)).toHaveLength(1);
      expect(texts(s, TWO)).toEqual([]);
    }));

  it("pauses every agent once when all accounts are out, and resumes them one by one [parity:F19] [parity:F25]", () =>
    withScenario({ accounts: { A: {}, B: {} }, jobs: [ONE, TWO] }, async (s) => {
      await s.saveAccounts("A", "B");
      s.job(ONE).working();
      s.job(TWO).hitLimit(); // already stopped by the limit when the pause begins
      s.accounts.A!.five = 100;
      s.accounts.B!.five = 100;
      s.accounts.B!.fiveResetsAt = s.now() + 50 * MINUTE; // the first to come back
      const paused = await s.until(
        "the pause",
        async () => {
          const info = await s.call("GET", "/usage-pause");
          return info.state === "paused" && texts(s, ONE).length > 0 && info;
        },
        { within: 10 * MINUTE },
      );
      expect(paused.agents).toHaveLength(2);
      expect(Math.abs(paused.until - s.accounts.B!.fiveResetsAt)).toBeLessThan(MINUTE);
      expect(texts(s, ONE)[0]).toMatch(/^Agentville: usage is out on every Claude account\./);
      const acted = await s.call("GET", "/acted-stops");
      expect(
        acted.entries.filter((entry: { action: string }) => entry.action === "checkpoint"),
      ).toEqual([expect.objectContaining({ jobId: ONE })]);

      await letRun(s, 30 * MINUTE);
      expect(texts(s, ONE)).toHaveLength(1); // told once, not every minute
      expect(texts(s, TWO)).toEqual([]); // it stands still already, and could only be refused again

      await s.until(
        "the resume",
        async () => (await s.call("GET", "/usage-pause")).state === "running",
        { within: HOUR },
      );
      expect(texts(s, ONE).slice(1)).toEqual([RESUME]);
      expect(texts(s, TWO)).toEqual([RESUME]);
      const [first, second] = [ONE, TWO]
        .map((id) => s.job(id).messages.at(-1)!.at)
        .sort((a, b) => a - b);
      expect(second! - first!).toBeGreaterThanOrEqual(1_900); // staggered
    }));

  it("ends the pause when the account in use is the first to come back, with an agent still stopped on it [parity:F18] [parity:F19]", () =>
    withScenario({ accounts: { A: {}, B: {} }, jobs: [ONE, TWO] }, async (s) => {
      await s.saveAccounts("A", "B");
      s.job(ONE).working();
      s.job(TWO).hitLimit("You've hit your session limit");
      s.accounts.A!.five = 100;
      s.accounts.B!.five = 100;
      s.accounts.A!.fiveResetsAt = s.now() + 50 * MINUTE;
      const state = async () => (await s.call("GET", "/usage-pause")).state;
      await s.until("the pause", async () => (await state()) === "paused", {
        within: 10 * MINUTE,
      });
      expect(s.signedInAs()).toBe("A");

      await s.until("the resume", async () => (await state()) === "running", { within: HOUR });
      expect(s.signedInAs()).toBe("A");
      expect(s.now()).toBeGreaterThan(s.accounts.A!.fiveResetsAt);
      expect(s.now()).toBeLessThan(s.accounts.B!.fiveResetsAt);
      for (const id of [ONE, TWO]) expect(texts(s, id).at(-1)).toBe(RESUME);
    }));

  it("does not pause anyone while the pause is turned off [parity:F19]", () =>
    withScenario({ accounts: { A: {} }, jobs: [ONE] }, async (s) => {
      await s.saveAccounts("A");
      expect((await s.call("POST", "/usage-pause", { enabled: false })).enabled).toBe(false);
      s.accounts.A!.five = 100;
      await letRun(s, 10 * MINUTE);
      expect(texts(s, ONE)).toEqual([]);
      expect((await s.call("GET", "/usage-pause")).state).toBe("running");
    }));

  const killSubAgent = (s: Scenario, name: string) => {
    const { transcript, sessionId } = s.job(ONE);
    const folder = NodePath.join(NodePath.dirname(transcript), sessionId, "subagents");
    NodeFS.mkdirSync(folder, { recursive: true });
    const file = NodePath.join(folder, `agent-${name}.jsonl`);
    const line = (record: object) =>
      `${JSON.stringify({ timestamp: DateTime.formatIso(DateTime.makeUnsafe(s.now())), sessionId, isSidechain: true, agentId: name, ...record })}\n`;
    NodeFS.writeFileSync(
      file,
      line({ type: "user", message: { role: "user", content: "Count the files" } }) +
        line({
          type: "assistant",
          isApiErrorMessage: true,
          error: "rate_limit",
          message: { model: "<synthetic>", content: [{ type: "text", text: LIMIT_TEXT }] },
        }),
    );
    NodeFS.writeFileSync(
      file.replace(/\.jsonl$/, ".meta.json"),
      JSON.stringify({ agentType: "general-purpose", description: "Count the files" }),
    );
    NodeFS.utimesSync(file, s.now() / 1000, s.now() / 1000);
  };

  it("tells a parent once to resume the sub-agents a limit killed [parity:F20]", () =>
    withScenario({ accounts: { A: {}, B: {} }, jobs: [ONE, TWO] }, async (s) => {
      await s.saveAccounts("A", "B");
      s.job(ONE).working();
      killSubAgent(s, "abc123");
      killSubAgent(s, "def456");
      await letRun(s, 5 * MINUTE);
      expect(texts(s, ONE)).toEqual([]); // requests don't work again yet

      s.accounts.A!.five = 100;
      await switchedTo(s, "B");
      await s.until("the message", () => texts(s, ONE).length > 0, { within: 15 * MINUTE });
      const [text] = texts(s, ONE);
      expect(text).toContain("2 of your sub-agents were stopped by the usage limit");
      expect(text).toContain("SendMessage");
      expect(text).toMatch(/abc123/);
      expect(text).toMatch(/def456/);
      await letRun(s, 30 * MINUTE);
      expect(texts(s, ONE)).toHaveLength(1);
      expect(texts(s, TWO)).toEqual([]);
    }));

  it("leaves killed sub-agents alone while that is turned off [parity:F20]", () =>
    withScenario({ accounts: { A: {}, B: {} }, jobs: [ONE] }, async (s) => {
      await s.saveAccounts("A", "B");
      expect((await s.call("POST", "/sub-limit", { enabled: false })).enabled).toBe(false);
      s.job(ONE).working();
      killSubAgent(s, "abc123");
      await s.advance(MINUTE);
      s.accounts.A!.five = 100;
      await switchedTo(s, "B");
      await letRun(s, 15 * MINUTE);
      expect(texts(s, ONE)).toEqual([]);
      expect((await s.call("GET", "/sub-limit")).enabled).toBe(false);
    }));

  const TWIN = "bbbb0001-0000-4000-8000-000000000000";
  /** A `recompact` that keeps the original and writes a much smaller copy. */
  const FAKE_RECOMPACT = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "version") console.log("recompact 9.9.9");
if (args[0] === "assemble") {
  const text = fs.readFileSync(args[1], "utf8").replaceAll(/"sessionId":"[^"]+"/g, '"sessionId":"${TWIN}"');
  fs.writeFileSync(args[args.indexOf("--out") + 1], text);
  console.log("${TWIN}");
  console.error("context ~400000 → ~60000 tokens");
}
`;
  const withRecompact = (enabled: boolean, body: (s: Scenario) => Promise<void>) =>
    withScenario(
      {
        accounts: { A: {}, B: {} },
        jobs: [ONE, TWO],
        programs: { recompact: FAKE_RECOMPACT },
      },
      async (s) => {
        await s.saveAccounts("A", "B");
        if (!enabled) await s.call("POST", "/switch-compact", { enabled: false });
        const reply = (tokens: number) => ({
          type: "assistant",
          message: {
            id: `msg_${tokens}`,
            model: "claude-opus-5-5",
            content: [{ type: "text", text: "Done." }],
            usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: tokens },
          },
        });
        s.job(ONE).write(reply(400_000));
        s.job(ONE).idle();
        s.job(TWO).write(reply(20_000)); // small: not worth a restart
        s.job(TWO).idle();
        await s.advance(MINUTE);
        s.accounts.A!.five = 100;
        await switchedTo(s, "B");
        await body(s);
      },
    );

  it("moves a large idle job to a compacted copy of its session on a switch [parity:F21]", () =>
    withRecompact(true, async (s) => {
      expect(s.claudeRuns("respawn")).toEqual([["respawn", ONE]]);
      expect(s.job(ONE).state().resumeSessionId).toBe(TWIN);
      expect(NodeFS.existsSync(s.job(ONE).transcript)).toBe(true); // the original stays
      expect(s.job(TWO).state().resumeSessionId).toBeUndefined();
      const { enabled, history } = await s.call("GET", "/switch-compact");
      expect(enabled).toBe(true);
      expect(history[0].results).toEqual([
        expect.objectContaining({ id: ONE, status: "compacted", after: 60_000 }),
      ]);
    }));

  it("compacts nothing while switch compaction is turned off [parity:F21]", () =>
    withRecompact(false, async (s) => {
      expect(s.claudeRuns("respawn")).toEqual([]);
      expect(s.job(ONE).state().resumeSessionId).toBeUndefined();
      expect((await s.call("GET", "/switch-compact")).history).toEqual([]);
    }));
});
