import { toSnapshot } from "@matthxie/switchboard-city/adapters/agentville";
import { agentsStore } from "@t3tools/agentville-client";
import { expect, it, vi } from "vite-plus/test";
import { replaySnapshot } from "./replay.fixture";

it("[parity:C9] reads Replay metadata through the proxy and applies the engine's hidden-agent filter", async () => {
  const payload = replaySnapshot();
  payload.agents.push({
    ...payload.agents[0]!,
    id: "quiet",
    project: "Archive",
    bucket: "resting",
    live: false,
    lastActivityAt: 1,
  });
  using request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(payload));
  const ready = Promise.withResolvers<void>();
  const stop = agentsStore.subscribe(ready.resolve);
  try {
    await ready.promise;
    expect(request).toHaveBeenCalledWith(
      "/api/agentville/agents",
      expect.objectContaining({ method: "GET" }),
    );
    const { snapshot, error } = agentsStore.getState();
    expect(error).toBeNull();
    expect(snapshot?.agents[0]).toMatchObject({
      owner: "t3",
      t3: { environmentId: "local", threadId: "replay-1" },
    });
    expect(toSnapshot(snapshot, { reduceMotion: false, hideQuiet: true })).toMatchObject({
      agents: [{ id: "t3:local:replay-1" }],
    });
    expect(
      toSnapshot(snapshot, { reduceMotion: false, hideQuiet: true, selected: "quiet" }),
    ).toMatchObject({
      agents: expect.arrayContaining([expect.objectContaining({ id: "quiet" })]),
    });
  } finally {
    stop();
  }
});
