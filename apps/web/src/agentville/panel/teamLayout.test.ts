import type { Agent } from "@t3tools/agentville-client";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";
import { buildTree } from "../../../../../packages/agentville-engine/upstream/web/src/tree-model.js";
import { keepOpenNotice } from "../notify/notice";
import { FIXTURE_NOW, makeAgent, MIN_MS } from "./fixtures";
import { ago, agoLong, changesLabel, instructionChipInfo, stoppedWhy } from "./model";
import { createOrderTracker, mergeHeldOrder, type StorageLike } from "./order";
import {
  buildAgentIndex,
  buildDockedTeamModel,
  buildFullTeamSections,
  computeDuplicateLookup,
  computeRevealed,
  computeTeamSets,
  matchesFilters,
  matchesQuery,
  SOLO_OPEN_KEY,
  type PanelFilters,
} from "./teamLayout";

const EMPTY_FILTERS: PanelFilters = {
  projects: [],
  harness: [],
  roles: [],
  bucket: null,
  showHidden: false,
};

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
}

describe("order tracker and engagement hold [parity:D12]", () => {
  it("seeds initial order by lastActivityAt oldest-first, appends newcomers, and holds order while engaged", () => {
    const storage = memoryStorage();
    const tracker = createOrderTracker(storage);
    const older = makeAgent({ id: "claude-code:a", lastActivityAt: FIXTURE_NOW - 20 * MIN_MS });
    const newer = makeAgent({ id: "claude-code:b", lastActivityAt: FIXTURE_NOW - 5 * MIN_MS });
    tracker.observe([newer, older]);
    expect([newer, older].toSorted(tracker.byRank).map((a) => a.id)).toEqual([
      "claude-code:a",
      "claude-code:b",
    ]);

    // Existing agent getting fresher activity never moves; newcomer appends at the end.
    const newcomer = makeAgent({ id: "claude-code:c", lastActivityAt: FIXTURE_NOW - 60 * MIN_MS });
    tracker.observe([{ ...older, lastActivityAt: FIXTURE_NOW }, newer, newcomer]);
    expect([newcomer, newer, older].toSorted(tracker.byRank).map((a) => a.id)).toEqual([
      "claude-code:a",
      "claude-code:b",
      "claude-code:c",
    ]);

    // While engaged (`hold = true`), existing items keep their order and newcomers insert in place.
    const held = mergeHeldOrder(
      ["a", "b"],
      [{ id: "b" }, { id: "c" }, { id: "a" }],
      (item) => item.id,
      true,
    );
    expect(held.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });
});

describe("team grouping and classification [parity:D1] [parity:A8] [parity:A9] [parity:A10] [parity:A11] [parity:A12]", () => {
  it("groups full-screen Team with Crowns first, project sections, shared single-card projects, and quiet hysteresis", () => {
    const boss = makeAgent({
      id: "claude-code:boss",
      name: "Big Boss",
      role: "boss",
      project: "alpha-app",
      bucket: "building",
      lastActivityAt: FIXTURE_NOW - 30 * MIN_MS,
    });
    const bossWorker = makeAgent({
      id: "claude-code:boss-w1",
      name: "Boss Worker",
      role: "sub",
      kind: "subagent",
      parentId: boss.id,
      project: "alpha-app",
      bucket: "resting",
      live: false,
      lastActivityAt: FIXTURE_NOW - 25 * MIN_MS,
    });
    const lead = makeAgent({
      id: "claude-code:lead",
      name: "API Lead",
      role: "lead",
      project: "alpha-app",
      bucket: "building",
      lastActivityAt: FIXTURE_NOW - 20 * MIN_MS,
    });
    const leadSub = makeAgent({
      id: "claude-code:lead-sub",
      name: "API Helper",
      role: "sub",
      kind: "subagent",
      parentId: lead.id,
      project: "alpha-app",
      bucket: "stalled",
      severity: "error",
      reason: "API error",
      lastActivityAt: FIXTURE_NOW - 10 * MIN_MS,
    });
    const alphaSolo = makeAgent({
      id: "claude-code:solo-1",
      name: "Alpha Solo",
      role: "solo",
      project: "alpha-app",
      bucket: "waiting",
      lastActivityAt: FIXTURE_NOW - 15 * MIN_MS,
    });
    const betaSolo = makeAgent({
      id: "codex:beta-solo",
      name: "Beta Solo",
      harness: "codex",
      role: "solo",
      project: "beta-api",
      bucket: "building",
      lastActivityAt: FIXTURE_NOW - 5 * MIN_MS,
    });
    const quietLead = makeAgent({
      id: "claude-code:quiet-lead",
      name: "Quiet Lead",
      role: "lead",
      project: "alpha-app",
      bucket: "resting",
      live: false,
      lastActivityAt: FIXTURE_NOW - 40 * MIN_MS,
    });
    const quietSub = makeAgent({
      id: "claude-code:quiet-sub",
      name: "Quiet Sub",
      role: "sub",
      kind: "subagent",
      parentId: quietLead.id,
      project: "alpha-app",
      bucket: "resting",
      live: false,
      lastActivityAt: FIXTURE_NOW - 40 * MIN_MS,
    });
    const importantStopped = makeAgent({
      id: "claude-code:imp",
      name: "Pinned Solo",
      role: "solo",
      project: "gamma-ops",
      bucket: "resting",
      reason: "Closed",
      live: false,
      important: true,
      lastActivityAt: FIXTURE_NOW - 2 * MIN_MS,
    });

    const agents = [
      boss,
      bossWorker,
      lead,
      leadSub,
      alphaSolo,
      betaSolo,
      quietLead,
      quietSub,
      importantStopped,
    ];
    const tracker = createOrderTracker(memoryStorage());
    tracker.observe(agents);
    const index = buildAgentIndex(agents, false);
    const sets = computeTeamSets(index.visible, index.byId, EMPTY_FILTERS, "");
    const awakeAt = new Map<string, number>();

    const sections = buildFullTeamSections({
      agents: index.visible,
      byId: index.byId,
      kids: index.kids,
      sets,
      awakeAt,
      now: FIXTURE_NOW,
      rankOf: tracker.rank,
      query: "",
      instructions: {
        "alpha-app": {
          files: [{ path: "AGENTS.md", over: true, why: "Too large" }],
          totalBytes: 51_200,
          approxTokens: 12_800,
          over: true,
        },
      },
    });

    expect(sections.map((s) => s.kind)).toEqual(["crowns", "project", "shared"]);
    expect(sections[0]!.cards).toHaveLength(1);
    expect(sections[0]!.cards[0]!.kind === "team" && sections[0]!.cards[0]!.restCount).toBe(1);
    expect(sections[1]!.projectName).toBe("alpha-app");
    expect(sections[1]!.instructions?.over).toBe(true);
    expect(sections[1]!.quiet).toEqual([{ id: quietLead.id, name: "Quiet Lead", count: 2 }]);
    expect(sections[2]!.hasEarlierSections).toBe(true);
    // Important resting agent stays awake in its own shared solo card (never folded away).
    expect(sections[2]!.cards.map((c) => c.key)).toEqual([
      "solocard:beta-api",
      "solocard:gamma-ops",
    ]);
    expect(stoppedWhy(importantStopped)).toBe("Closed");
  });

  it("pins Important and Needs-a-click descendants under folded parents and folds resting solos in docked mode", () => {
    const boss = makeAgent({ id: "boss-1", name: "Boss", role: "boss", bucket: "building" });
    const lead = makeAgent({
      id: "lead-1",
      name: "Lead",
      role: "lead",
      parentId: boss.id,
      bucket: "resting",
      live: false,
    });
    const promptSub = makeAgent({
      id: "sub-prompt",
      name: "Needs Click",
      role: "sub",
      kind: "subagent",
      parentId: lead.id,
      bucket: "stalled",
      severity: "attention",
      prompt: "permission",
      reason: "Needs a click: permission prompt",
    });
    const soloAwake = makeAgent({
      id: "solo-a",
      name: "Awake Solo",
      role: "solo",
      bucket: "building",
    });
    const soloRest = makeAgent({
      id: "solo-r",
      name: "Resting Solo",
      role: "solo",
      bucket: "resting",
      live: false,
    });
    const agents = [boss, lead, promptSub, soloAwake, soloRest];
    const tracker = createOrderTracker(memoryStorage());
    tracker.observe(agents);
    const index = buildAgentIndex(agents, false);
    const sets = computeTeamSets(index.visible, index.byId, EMPTY_FILTERS, "");
    const revealed = computeRevealed(sets, index.byId, EMPTY_FILTERS, "", null);

    const model = buildDockedTeamModel({
      agents: index.visible,
      byId: index.byId,
      kids: index.kids,
      sets,
      teamOpen: new Set(),
      revealed,
      unrevealed: new Set(),
      restExpanded: new Set(),
      rankOf: tracker.rank,
      query: "",
    });

    expect(model.crowns[0]!.open).toBe(false);
    expect(model.crowns[0]!.summary?.count).toBe(2);
    expect(model.crowns[0]!.summary?.tally.stalled).toBe(1);
    expect(model.crowns[0]!.pins.map((p) => p.agent.id)).toEqual(["sub-prompt"]);
    expect(model.restSolos).toBe(1);
    expect(model.soloOpen).toBe(false);
    expect(model.solos.map((s) => s.agent.id)).toEqual(["solo-a"]);

    // Selecting the resting solo reveals Solo without touching persisted teamOpen.
    const revealedOnSelect = computeRevealed(sets, index.byId, EMPTY_FILTERS, "", "solo-r");
    expect(revealedOnSelect.has(SOLO_OPEN_KEY)).toBe(true);
  });

  it("keeps a resting agent with an unread notice in view, and while the notice is being read", () => {
    const notice = { title: "Agents stopped", message: "All accounts are out", at: 1, count: 1 };
    const lead = makeAgent({ id: "lead", role: "lead", bucket: "building" });
    const told = makeAgent({ id: "told", parentId: "lead", bucket: "resting", notice });
    const solo = makeAgent({ id: "solo", bucket: "resting", notice });
    /** The rows of the docked list: pins under the folded lead, its open reports, and Solo. */
    const rows = (agents: ReadonlyArray<Agent>, showHidden = false) => {
      const index = buildAgentIndex(agents, showHidden);
      const sets = computeTeamSets(index.visible, index.byId, EMPTY_FILTERS, "");
      const team = (teamOpen: ReadonlyArray<string>) =>
        buildDockedTeamModel({
          agents: index.visible,
          byId: index.byId,
          kids: index.kids,
          sets,
          teamOpen: new Set(teamOpen),
          revealed: new Set(),
          unrevealed: new Set(),
          restExpanded: new Set(),
          rankOf: () => 0,
          query: "",
        });
      return [
        team([]).heads[0]!.pins.map((p) => p.agent.id),
        team(["lead"]).heads[0]!.children.map((c) => c.agent.id),
        team([]).solos.map((s) => s.agent.id),
      ];
    };
    const read = [lead, { ...told, notice: null }, { ...solo, notice: null }];
    expect(rows([lead, told, solo])).toEqual([["told"], ["told"], ["solo"]]);
    expect(rows(read)).toEqual([[], [], []]);
    // The open agent's row stays under the pointer until another agent is opened.
    expect(rows(keepOpenNotice(read, { id: "told" }, "told"))).toEqual([[], ["told"], []]);
    expect(rows(keepOpenNotice(read, { id: "solo" }, "solo"))).toEqual([[], [], ["solo"]]);
    expect(rows(keepOpenNotice(read, { id: "solo" }, "lead"))).toEqual([[], [], []]);
    // One the person hid folds away, also while the list shows the hidden ones.
    const hid = [lead, { ...told, hidden: true }, { ...solo, hidden: true }];
    expect(rows(hid, true)).toEqual([[], [], []]);

    // The vendored tree goes by the same mark.
    const cards = (agents: ReadonlyArray<Agent>) =>
      buildTree(agents, {}).groups.flatMap(({ roots }) =>
        roots.flatMap(({ a, kids }) => [a.id, ...kids.map((kid) => kid.a.id)]),
      );
    expect(cards([lead, told, solo])).toEqual(["lead", "told", "solo"]);
    expect(cards(read)).toEqual(["lead"]);
    expect(cards(keepOpenNotice(read, { id: "told" }, "told"))).toEqual(["lead", "told"]);
  });

  it("matches search across name, title, project, PR id and session id, and formats chips", () => {
    const agent = makeAgent({
      id: "claude-code:abc12345-0000",
      name: "Release Manager",
      title: "Cut v2 build",
      project: "platform-web",
      bucket: "stalled",
      severity: "attention",
      prompt: "plan",
      prs: [
        {
          id: "42",
          href: "https://github.com/example/repo/pull/42",
          state: "open",
          checks: { passed: 5, failed: 2, pending: 1 },
          review: "changes",
        },
      ],
      changes: { added: 120, removed: 14, files: 3 },
    });

    expect(matchesQuery(agent, "release")).toBe(true);
    expect(matchesQuery(agent, "v2 build")).toBe(true);
    expect(matchesQuery(agent, "platform")).toBe(true);
    expect(matchesQuery(agent, "#42")).toBe(true);
    expect(matchesQuery(agent, "abc12345")).toBe(true);
    expect(matchesQuery(agent, "nonexistent")).toBe(false);

    expect(matchesFilters(agent, { ...EMPTY_FILTERS, bucket: "prompt" }, "")).toBe(true);
    expect(matchesFilters(agent, { ...EMPTY_FILTERS, bucket: "error" }, "")).toBe(false);

    expect(mSource(changesLabel(agent.changes!))).toBe("+120 −14 · 3 files");

    const instr = instructionChipInfo({
      files: [{ path: "/work/alpha/CLAUDE.md", over: true, why: "40 KB exceeds 20 KB" }],
      totalBytes: 40_960,
      approxTokens: 10_240,
      over: true,
    });
    expect(instr?.kb).toBe(40);
    expect(instr?.tip).toContain("CLAUDE.md: 40 KB exceeds 20 KB");

    const dup1 = makeAgent({ id: "claude-code:1111aaaa", name: "Same Name" });
    const dup2 = makeAgent({ id: "claude-code:2222bbbb", name: "Same Name" });
    const dupOf = computeDuplicateLookup([dup1, dup2], "", 0);
    expect(dupOf(dup1)).toBe("1111aaaa");
    expect(dupOf(dup2)).toBe("2222bbbb");

    expect(ago(30_000)).toBe("<1m");
    expect(ago(45 * MIN_MS)).toBe("45m");
    expect(mSource(agoLong(30_000))).toBe("under a minute");
    expect(mSource(agoLong(MIN_MS))).toBe("1 minute");
    expect(mSource(agoLong(120 * MIN_MS))).toBe("2 hours");
  });
});

describe("docked pins", () => {
  it("lists a crowned agent that reports to another crowned agent once, under Crowns", () => {
    const agents = [
      makeAgent({ id: "plans", role: "boss", important: true }),
      makeAgent({ id: "bb", role: "boss", important: true, parentId: "plans" }),
      makeAgent({ id: "helper", role: "sub", parentId: "plans", bucket: "resting" }),
      makeAgent({ id: "identity", role: "lead", important: true, parentId: "plans" }),
    ];
    const index = buildAgentIndex(agents, false);
    const model = buildDockedTeamModel({
      agents: index.visible,
      byId: index.byId,
      kids: index.kids,
      sets: computeTeamSets(index.visible, index.byId, EMPTY_FILTERS, ""),
      teamOpen: new Set(),
      revealed: new Set(),
      unrevealed: new Set(),
      restExpanded: new Set(),
      rankOf: (agent) => agents.findIndex((item) => item.id === agent.id),
      query: "",
    });
    expect(model.crowns.map((node) => node.agent.id)).toEqual(["plans", "bb"]);
    expect(model.crowns[0]!.pins.map((pin) => pin.agent.id)).toEqual(["identity"]);
  });
});
