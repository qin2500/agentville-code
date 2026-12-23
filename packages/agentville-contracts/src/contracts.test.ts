import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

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

  it("accepts a thread whose provider the engine does not know, null or left out", () => {
    const { provider: _provider, ...rest } = firstAgent;
    const agents = [{ ...rest, provider: null }, rest];
    const snapshot = decodeSnapshot({ ...agentsFixture, agents });
    expect(snapshot.agents.map((agent) => agent.provider)).toEqual([null, undefined]);
  });

  it("drops only the agents it can't read, and logs their id and field, not the value", () => {
    using log = vi.spyOn(console, "log").mockImplementation(() => {});
    const [first, second, third] = agentsFixture.agents;
    const { id: _id, ...nameless } = third!;
    const body = {
      ...agentsFixture,
      agents: [first, { ...second, name: { text: "SECRET-value" } }, nameless, "junk", third],
    };
    const ids = [first!.id, third!.id];
    expect(decodeSnapshot(body).agents.map((agent) => agent.id)).toEqual(ids);
    const { unreadAgentIds, warnings } = decodeSnapshot(body);
    expect(unreadAgentIds).toEqual([second!.id]);
    expect(warnings).toEqual([...agentsFixture.warnings, "3 agents couldn't be read"]);
    // The page polls every two seconds: the same problem is logged once.
    expect(decodeSnapshot(body).agents.map((agent) => agent.id)).toEqual(ids);
    const lines = log.mock.calls.map((call) => call.join(" "));
    expect(lines.filter((line) => line.includes(second!.id))).toHaveLength(1);
    expect(lines.find((line) => line.includes(second!.id))).toContain("name");
    expect(lines).toHaveLength(3);
    expect(lines.join("\n")).not.toContain("SECRET-value");
  });

  it("reads whether an outgoing message is paused, and keeps the rest of the message", () => {
    const item = { id: "o-1", kind: "ask", subject: "Invoices", autoAt: 1, held: false };
    const outbox = [{ ...item, paused: true }, { ...item, paused: false }, item];
    const snapshot = decodeSnapshot({
      ...agentsFixture,
      gateway: { ...agentsFixture.gateway, outbox },
    });
    expect(snapshot.gateway?.outbox).toEqual(outbox);
    expect(snapshot.gateway?.outbox.map((entry) => entry.paused)).toEqual([true, false, undefined]);
  });

  it("refuses a fleet of which no agent can be read, instead of showing an empty one", () => {
    using _log = vi.spyOn(console, "log").mockImplementation(() => {});
    const agents = agentsFixture.agents.map(({ lastActivityAt: _renamed, ...rest }) => rest);
    expect(() => decodeSnapshot({ ...agentsFixture, agents })).toThrow(
      "None of the engine's agents could be read",
    );
    // A machine without agents is not a broken one.
    const empty = decodeSnapshot({ ...agentsFixture, agents: [] });
    expect(empty).toMatchObject({ agents: [], warnings: agentsFixture.warnings });
    expect(empty).not.toHaveProperty("unreadAgentIds");
  });

  it("still refuses an answer that is not a snapshot", () => {
    expect(() => decodeSnapshot({ ...agentsFixture, agents: "none" })).toThrow();
    expect(() => decodeSnapshot({ agents: [] })).toThrow();
  });
});

describe("BridgeMessage", () => {
  it.each(bridgeFixture)("decodes $type unchanged", (frame) => {
    expect(decodeBridge(frame)).toEqual(frame);
  });
});
