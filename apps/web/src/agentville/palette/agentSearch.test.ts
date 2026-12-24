import { describe, expect, it } from "vite-plus/test";

import { makeAgent } from "../panel/fixtures";
import { matchesQuery } from "../panel/teamLayout";
import { PALETTE_AGENT_LIMIT, searchAgents } from "./agentSearch";

const ids = (agents: Parameters<typeof searchAgents>[0], query: string, showHidden = false) =>
  searchAgents(agents, query, showHidden).map((agent) => agent.id);

describe("searchAgents", () => {
  it("puts the best name match first, then titles, projects and ids", () => {
    const agents = [
      makeAgent({ id: "codex:build-1", name: "Zed" }),
      makeAgent({ id: "project", name: "Yak", project: "build-tools" }),
      makeAgent({ id: "title", name: "Xen", title: "Fix the build" }),
      makeAgent({ id: "inside", name: "Rebuild" }),
      makeAgent({ id: "word", name: "The build" }),
      makeAgent({ id: "start", name: "Builder" }),
      makeAgent({ id: "exact", name: "Build" }),
      makeAgent({ id: "none", name: "Other" }),
    ];
    expect(ids(agents, " BUILD ")).toEqual([
      "exact",
      "start",
      "word",
      "inside",
      "title",
      "project",
      "codex:build-1",
    ]);
  });

  it("puts agents that need you first among equal matches", () => {
    const agents = (["resting", "building", "waiting", "stalled"] as const).map((bucket) =>
      makeAgent({ id: bucket, name: `Lead ${bucket}`, bucket }),
    );
    expect(ids(agents, "lead")).toEqual(["stalled", "waiting", "building", "resting"]);
  });

  it("finds hidden agents only when the panel shows them", () => {
    const agents = [makeAgent({ id: "a", name: "Boss", hidden: true })];
    expect(ids(agents, "boss")).toEqual([]);
    expect(ids(agents, "boss", true)).toEqual(["a"]);
  });

  it("keeps the best few of 1,000 agents, all of them panel search matches", () => {
    const agents = Array.from({ length: 1000 }, (_, i) =>
      makeAgent({ id: `agent-${i}`, name: i === 999 ? "API" : `Worker ${i} api` }),
    );
    const found = searchAgents(agents, "api", false);
    expect(found).toHaveLength(PALETTE_AGENT_LIMIT);
    expect(found[0]!.id).toBe("agent-999");
    expect(found.every((agent) => matchesQuery(agent, "api"))).toBe(true);
    expect(ids(agents, "")).toEqual([]);
  });
});
