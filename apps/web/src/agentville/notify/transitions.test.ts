// Port of the legacy `test/notify.test.mjs`.
import { describe, expect, it } from "vite-plus/test";

import { transitions } from "./transitions";

type Agent = Parameters<typeof transitions>[1][number];

const href = "https://github.com/example/demo-app/pull/101";
const pr = (failed: number, state = "open") => ({
  id: "101",
  href,
  state,
  checks: { passed: 3, failed, pending: 0 },
});
const agent = (patch: Partial<Agent>) =>
  ({
    id: "a",
    name: "API Lead",
    project: "demo-app",
    bucket: "building",
    reason: "",
    severity: null,
    prompt: null,
    since: 1,
    prs: [],
    ask: null,
    hidden: false,
    ...patch,
  }) as unknown as Agent;
const snap = (patch: Partial<Agent> = {}) => [agent(patch)];
const ALL = { input: true, finished: true, checks: true };
const turn = { bucket: "stalled", reason: "Turn finished — awaiting your reply" } as const;

describe("transitions", () => {
  it("notifies once when an agent starts needing input, never for clicks or errors", () => {
    const before = snap();
    const asked = snap({
      bucket: "stalled",
      reason: "Needs your input",
      severity: "attention",
      since: 5,
      ask: { needs: "Pick one?", suggestedReply: "" },
    });
    expect(transitions(before, asked, ALL)).toEqual([
      {
        kind: "input",
        id: "a",
        key: "input:a:5",
        tag: "va-input:a",
        name: "API Lead",
        project: "demo-app",
        needs: "Pick one?",
      },
    ]);
    expect(transitions(asked, asked, ALL)).toEqual([]);
    const click = snap({ bucket: "stalled", reason: "Needs a click", prompt: "permission" });
    expect(transitions(before, click, ALL)).toEqual([]);
    const error = snap({ bucket: "stalled", reason: "API error (529)", severity: "error" });
    expect(transitions(before, error, ALL)).toEqual([]);
    const cont = snap({ bucket: "stalled", reason: 'Restarted mid-task: send "continue"' });
    expect(transitions(before, cont, ALL)[0]?.kind).toBe("input");
  });

  it("notifies finished only from building", () => {
    expect(transitions(snap(), snap({ ...turn, since: 9 }), ALL)).toMatchObject([
      { kind: "finished", done: false, key: "finished:a:9", tag: "va-finished:a" },
    ]);
    expect(transitions(snap(), snap({ bucket: "resting", reason: "Done" }), ALL)).toMatchObject([
      { kind: "finished", done: true },
    ]);
    expect(transitions(snap({ bucket: "waiting" }), snap(turn), ALL)).toEqual([]);
    expect(transitions(snap(), snap({ bucket: "resting", reason: "Closed" }), ALL)).toEqual([]);
  });

  it("notifies failing checks once per PR, not when unknown before or already failing", () => {
    const ok = snap({ prs: [pr(0)] });
    const bad = snap({ prs: [pr(2)] });
    expect(transitions(ok, bad, ALL)).toMatchObject([
      { kind: "checks", tag: `va-checks:${href}`, key: `checks:${href}:2`, pr: "101", failed: 2 },
    ]);
    expect(transitions(bad, bad, ALL)).toEqual([]);
    expect(transitions(snap({ prs: [{ id: "101", href }] }), bad, ALL)).toEqual([]);
    expect(transitions(ok, snap({ prs: [pr(2, "merged")] }), ALL)).toEqual([]);
  });

  it("respects toggles and skips new and hidden agents", () => {
    const after = snap(turn);
    expect(transitions(snap(), after, { input: true, checks: true })).toEqual([]);
    expect(transitions([], after, ALL)).toEqual([]);
    expect(transitions(null, after, ALL)).toEqual([]);
    expect(transitions(snap(), snap({ ...turn, hidden: true }), ALL)).toEqual([]);
  });
});
