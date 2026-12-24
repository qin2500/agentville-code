import type { Agent, AgentsState, AgentsStore } from "@t3tools/agentville-client";
import { resetPanelTrackers } from "./AgentvillePanel";
import { isError, isPrompt, type AgentsSnapshot, type PanelMode } from "./model";
import { usePanelStore } from "./panelStore";

export const FIXTURE_NOW = 1_700_000_000_000;
export const MIN_MS = 60_000;

export function makeAgent(overrides: Partial<Agent> & { readonly id: string }): Agent {
  return {
    harness: "claude-code",
    provider: "claude",
    kind: "job",
    jobId: null,
    name: overrides.id,
    safeName: overrides.name ?? overrides.id,
    shortName: "",
    title: "",
    project: "alpha-app",
    cwd: "/work/alpha-app",
    role: "solo",
    roleSource: "default",
    parentId: null,
    childIds: [],
    bucket: "building",
    reason: "",
    reasonSource: "",
    severity: null,
    prompt: null,
    limitStop: null,
    subsStopped: null,
    since: FIXTURE_NOW - 5 * MIN_MS,
    lastActivityAt: FIXTURE_NOW - 5 * MIN_MS,
    sizeBytes: 1024,
    color: null,
    live: true,
    prs: [],
    ask: null,
    resume: null,
    reopened: null,
    neverStarted: false,
    replacedBy: null,
    olderCopies: 0,
    hidden: false,
    important: false,
    overrides: null,
    handoff: null,
    handedOffFrom: null,
    startedBy: null,
    notice: null,
    changes: null,
    ...overrides,
  };
}

export function makeSnapshot(
  agents: ReadonlyArray<Agent>,
  extra: Partial<Omit<AgentsSnapshot, "agents" | "counts">> = {},
): AgentsSnapshot {
  const visible = agents.filter((a) => !a.hidden);
  return {
    serverTime: FIXTURE_NOW,
    sources: { claude: true, codex: true },
    warnings: [],
    ...extra,
    agents,
    counts: {
      building: visible.filter((a) => a.bucket === "building").length,
      stalled: visible.filter((a) => a.bucket === "stalled").length,
      waiting: visible.filter((a) => a.bucket === "waiting").length,
      resting: visible.filter((a) => a.bucket === "resting").length,
      errors: visible.filter(isError).length,
      prompts: visible.filter(isPrompt).length,
      continuable: 0,
    },
  };
}

export interface MockAgentsStore extends AgentsStore {
  readonly push: (next: AgentsState) => void;
}

export function createMockAgentsStore(initial: AgentsState): MockAgentsStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: () => {},
    push(next) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}

export function resetPanelState(mode: PanelMode = "full"): void {
  if (typeof localStorage !== "undefined") {
    for (const key of [
      "va.panel",
      "va.panelW",
      "va.view",
      "va.density",
      "va.teamOpen",
      "va.rank",
    ]) {
      localStorage.removeItem(key);
    }
    localStorage.setItem("va.panel", JSON.stringify(mode));
  }
  resetPanelTrackers();
  usePanelStore.getState().hydrateFromStorage();
}
