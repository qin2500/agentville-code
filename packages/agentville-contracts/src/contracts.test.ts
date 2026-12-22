import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import agentsFixture from "./fixtures/agents.json" with { type: "json" };
import bridgeFixture from "./fixtures/bridge.json" with { type: "json" };
import refusedFixture from "./fixtures/engine-refused.json" with { type: "json" };
import engineFixture from "./fixtures/engine.json" with { type: "json" };
import { AgentsSnapshot, BridgeMessage, ENGINE_API_VERSION, EngineInfo } from "./index.ts";

const decodeSnapshot = Schema.decodeUnknownSync(AgentsSnapshot);
const decodeInfo = Schema.decodeUnknownSync(EngineInfo);
const decodeBridge = Schema.decodeUnknownSync(BridgeMessage);

const firstAgent = agentsFixture.agents[0]!;

describe("EngineInfo", () => {
  it("decodes a running engine", () => {
    const info = decodeInfo(engineFixture);
    expect(info.apiVersion).toBe(ENGINE_API_VERSION);
    expect(info.bridge?.enabled).toBe(false);
  });

  it("decodes a refused engine", () => {
    expect(decodeInfo(refusedFixture).refusal?.code).toBe("locked");
  });
});

describe("AgentsSnapshot", () => {
  it("decodes every section of the fixture", () => {
    const snapshot = decodeSnapshot(agentsFixture);
    expect(snapshot.agents.map((agent) => agent.harness)).toEqual([
      "claude-code",
      "claude-code",
      "codex",
      "gemini-cli",
      "t3",
    ]);
    expect(snapshot.agents[4]?.t3).toEqual({ environmentId: "env-1", threadId: "thread-5" });
    expect(snapshot.dock?.loading).toHaveLength(1);
    expect(snapshot.term?.plain).toHaveLength(1);
  });

  it("ignores fields a newer engine adds", () => {
    const snapshot = decodeSnapshot({
      ...agentsFixture,
      addedSection: { any: 1 },
      agents: [{ ...firstAgent, addedField: "x", harness: "new-harness" }],
    });
    expect(snapshot.agents[0]?.harness).toBe("new-harness");
    expect(snapshot.agents[0]).not.toHaveProperty("addedField");
  });

  it("keeps the snapshot when an engine adds a bucket, role or severity", () => {
    const snapshot = decodeSnapshot({
      ...agentsFixture,
      agents: [{ ...firstAgent, bucket: "new", role: "new", severity: "new" }],
    });
    expect(snapshot.agents[0]).toMatchObject({ bucket: "resting", role: "solo", severity: null });
  });

  it("decodes without the optional sections", () => {
    const { serverTime, counts, agents, sources, warnings } = agentsFixture;
    expect(() => decodeSnapshot({ serverTime, counts, agents, sources, warnings })).not.toThrow();
  });

  it("rejects an agent without an id", () => {
    const { id: _id, ...agent } = firstAgent;
    expect(() => decodeSnapshot({ ...agentsFixture, agents: [agent] })).toThrow();
  });
});

describe("BridgeMessage", () => {
  it.each(bridgeFixture)("decodes $type unchanged", (frame) => {
    expect(decodeBridge(frame)).toEqual(frame);
  });
});
