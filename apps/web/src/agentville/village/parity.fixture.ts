import { replaySnapshot } from "./replay.fixture";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** One villager of every status, a lead with its subagents, a shipped PR and a big old project. */
export function paritySnapshot(now = Date.now()) {
  const base = replaySnapshot();
  const agent = (id: string, project: string, over: object = {}) => ({
    ...base.agents[0]!,
    id,
    owner: "engine",
    harness: "claude-code",
    t3: undefined,
    name: id,
    safeName: id,
    shortName: id,
    title: id,
    project,
    bucket: "building",
    lastActivityAt: now,
    since: now,
    ...over,
  });
  const agents = [
    agent("lead", "harbor-app", { role: "lead", kind: "job", childIds: ["sub-a", "sub-b"] }),
    agent("sub-a", "harbor-app", { role: "sub", kind: "subagent", parentId: "lead" }),
    agent("sub-b", "harbor-app", { role: "sub", kind: "subagent", parentId: "lead" }),
    agent("needs-you", "harbor-app", { bucket: "stalled", severity: "attention" }),
    agent("errored", "harbor-app", { bucket: "stalled", severity: "error" }),
    agent("prompted", "harbor-app", { bucket: "stalled", prompt: "permission" }),
    agent("waiting", "docs-site", { bucket: "waiting" }),
    agent("starred", "docs-site", { important: true }),
    agent("noticed", "docs-site", {
      notice: { at: now, count: 1, title: "Look at this", message: "Look at this" },
    }),
    agent("resting", "docs-site", { bucket: "resting", lastActivityAt: now - 2 * HOUR }),
    ...Array.from({ length: 14 }, (_, i) =>
      agent("old-" + i, "old-town", { bucket: "resting", lastActivityAt: now - (30 + i) * DAY }),
    ),
    agent("loner", "tiny-tool", { name: "a-very-long-agent-name-".repeat(10) }),
  ];
  const project = (name: string, prs: object[] = []) => ({
    name,
    prs,
    agentsEver: agents.filter((a) => a.project === name).length,
    transcriptBytes: 1_000_000,
    firstSeenAt: now - 40 * DAY,
  });
  const pr = (n: number, live: boolean, agentIds: string[]) => ({
    id: String(n),
    href: "https://github.com/example/demo-app/pull/" + n,
    firstSeenAt: now - 10 * DAY,
    agentIds,
    live,
  });
  return {
    ...base,
    serverTime: now,
    counts: {
      building: 21,
      stalled: 14,
      waiting: 5,
      resting: 19,
      errors: 2,
      prompts: 6,
      continuable: 0,
    },
    agents,
    projects: [
      project("harbor-app", [pr(101, true, ["lead"]), pr(99, false, [])]),
      project("docs-site", [pr(7, false, [])]),
      project("old-town"),
      project("tiny-tool"),
      // Every file of this project is gone: only its history is left.
      project("archived-lib", [pr(3, false, [])]),
    ],
  };
}
