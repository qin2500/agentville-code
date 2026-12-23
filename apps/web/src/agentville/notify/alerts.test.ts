// Legacy `main.js` behaviour per poll, and the notice rules of `test/notify-ui.test.mjs`.
import { describe, expect, it } from "vite-plus/test";

import { replaySnapshot } from "../village/replay.fixture";
import { createAlerts, titlePrefix } from "./alerts";
import { byDisplayRank, displayState, maskClearedNotices, noticeLine, noticeRow } from "./notice";

type Snapshot = Parameters<ReturnType<typeof createAlerts>>[0];
type Agent = Snapshot["agents"][number];

const base = replaySnapshot() as unknown as Snapshot;
const notice = { message: "\nDeploy finished\nSee the board", title: "", at: 7, count: 1 };
const agent = (patch: Partial<Agent>): Agent => ({ ...base.agents[0]!, ...patch });
const snap = (agents: Agent[], counts: Partial<Snapshot["counts"]> = {}): Snapshot => ({
  ...base,
  agents,
  counts: { ...base.counts, stalled: 0, errors: 0, prompts: 0, ...counts },
});
const off = { click: false, kinds: { input: false, finished: false, checks: false } };
const prompting = agent({ id: "p", bucket: "stalled", prompt: "permission" });

describe("alerts", () => {
  it("says nothing about what was already true at load", () => {
    const step = createAlerts();
    const first = step(snap([prompting], { stalled: 1, prompts: 1 }), { ...off, click: true });
    expect(first).toMatchObject({ notify: [], chime: false, newClicks: [], stalledChanged: null });
    expect(first.badge).toEqual({ notes: 0, clicks: 1, stalled: 1, dot: "prompt" });
  });

  it("chimes and notifies when an agent newly needs a click, once", () => {
    const step = createAlerts();
    step(snap([agent({ id: "p" })]), off);
    const next = step(snap([prompting], { stalled: 1 }), { ...off, click: true });
    expect(next.chime).toBe(true);
    expect(next.notify).toMatchObject([{ kind: "click", tag: "va-prompt:p" }]);
    const same = step(snap([prompting], { stalled: 1 }), { ...off, click: true });
    expect(same).toMatchObject({ notify: [], chime: false });
  });

  it("chimes when the stalled count rises, not when it falls", () => {
    const step = createAlerts();
    step(snap([], { stalled: 1 }), off);
    expect(step(snap([], { stalled: 2 }), off)).toMatchObject({ chime: true, stalledChanged: 2 });
    expect(step(snap([], { stalled: 1 }), off)).toMatchObject({ chime: false, stalledChanged: 1 });
  });

  it("never fires the same transition twice when an agent flaps", () => {
    const step = createAlerts();
    const on = { ...off, kinds: { ...off.kinds, finished: true } };
    const done = snap([agent({ bucket: "resting", reason: "Done", since: 3 })]);
    step(snap([agent({})]), on);
    expect(step(done, on).notify).toHaveLength(1);
    step(snap([agent({})]), on);
    expect(step(done, on).notify).toHaveLength(0);
  });

  it("titles notices first, then clicks, then stalled", () => {
    const badge = { notes: 1, clicks: 2, stalled: 3, dot: null };
    expect(titlePrefix(badge, "to click")).toBe("(\u2709 1) ");
    expect(titlePrefix({ ...badge, notes: 0 }, "to click")).toBe("(2 to click) ");
    expect(titlePrefix({ ...badge, notes: 0, clicks: 0 }, "to click")).toBe("(3) ");
    expect(titlePrefix({ notes: 0, clicks: 0, stalled: 0, dot: null }, "to click")).toBe("");
  });
});

describe("notices", () => {
  it("beat every state and leave the bucket alone", () => {
    const noticed = agent({ id: "n", bucket: "resting", notice });
    const list = [agent({ id: "s", bucket: "stalled" }), noticed].sort(byDisplayRank);
    expect(list[0]?.id).toBe("n");
    expect(displayState(noticed)).toBe("notice");
    expect(noticed.bucket).toBe("resting");
    expect(noticeLine(notice)).toBe("Deploy finished");
  });

  it("stay hidden once cleared until a newer one arrives", () => {
    const cleared = new Map([["n", 7]]);
    const stale = snap([agent({ id: "n", notice })]);
    expect(maskClearedNotices(stale, cleared).agents[0]?.notice).toBeNull();
    const newer = snap([agent({ id: "n", notice: { ...notice, at: 8 } })]);
    expect(maskClearedNotices(newer, cleared)).toBe(newer);
    maskClearedNotices(snap([agent({ id: "n", notice: null })]), cleared);
    expect(cleared.size).toBe(0);
  });

  it("colour a row until opened, then keep the message under it", () => {
    const row = noticeRow(agent({ id: "n", notice: { ...notice, count: 2 } }), null);
    expect(row?.line).toBe("Deploy finished (\u00d72)");
    expect(row?.className).toContain("bg-[#0b2e31]!");
    const read = noticeRow(agent({ id: "n", notice: null }), { id: "n", notice });
    expect(read?.body).toBe(notice.message);
    expect(noticeRow(agent({ id: "other", notice: null }), { id: "n", notice })).toBeNull();
  });

  it("colour the row and count in the title for T3-owned agents too", () => {
    const owned = agent({ id: "t", owner: "t3", bucket: "stalled", severity: "error", notice });
    expect(noticeRow(owned, null)?.className).toContain("bg-[#0b2e31]!");
    expect(displayState(owned)).toBe("notice");
    const result = createAlerts()(snap([owned], { stalled: 1, errors: 1 }), off);
    expect(result.badge.notes).toBe(1);
    expect(titlePrefix(result.badge, "to click")).toBe("(\u2709 1) ");
  });
});
