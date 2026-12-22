import { expect, it, vi } from "vite-plus/test";
import type { Agent } from "@t3tools/agentville-client";
import actions from "../registry/agentActions/act-jobs";
import { replaySnapshot } from "../village/replay.fixture";
import { useLaunch } from "./actions";

const state = vi.hoisted(() => ({ agent: null as Agent | null, running: [] as string[] }));
vi.mock("../village/store", async () => {
  const { createEngineClient } = await import("@t3tools/agentville-client");
  return {
    villageClient: createEngineClient({ baseUrl: "/api/agentville" }),
    villageStore: {
      getState: () => ({
        snapshot: {
          agents: [state.agent],
          open: { terminal: "Example" },
          term: { running: state.running },
        },
      }),
    },
  };
});

const job: Agent = {
  ...replaySnapshot().agents[0]!,
  owner: "engine",
  t3: null,
  harness: "claude-code",
  kind: "job",
  jobId: "deadbeef",
  id: "claude-code:example",
  bucket: "building",
  role: "solo",
  permissionMode: "",
  resume: "claude attach deadbeef",
};
const ctx = { agent: job, surface: "menu" as const };
const action = (id: string) => actions.find((a) => a.id === id)!;

it("[parity:B3] [parity:B4] [parity:B5] keeps job actions behind review and excludes owned threads", async () => {
  for (const id of ["stop", "fork", "bypass"]) {
    expect(action(id).when(ctx)).toBe(true);
    expect(action(id).when({ ...ctx, agent: { ...job, owner: "t3" } })).toBe(false);
  }
  for (const kind of ["stop", "fork"]) {
    await action(kind).run(ctx);
    expect(useLaunch.getState().request).toEqual({ kind, agent: job });
    useLaunch.setState({ request: null });
  }
  expect(action("bypass").confirm).toBeTruthy();
  expect(
    action("bypass").when({ ...ctx, agent: { ...job, permissionMode: "bypassPermissions" } }),
  ).toBe(false);
});

it("[parity:B6] checks current state again after the menu opens", async () => {
  using send = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
  const open = action("open-external");
  state.agent = job;
  expect(open.when(ctx)).toBe(true);
  state.agent = { ...job, reopened: "elsewhere" };
  await open.run(ctx);
  state.agent = job;
  state.running = [job.id];
  await open.run(ctx);
  expect(send).not.toHaveBeenCalled();
  state.running = [];
  await open.run(ctx);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "/api/agentville/open/claude-code%3Aexample",
    expect.objectContaining({ method: "POST", body: "{}" }),
  );
});

it("[parity:B7] copies the engine command without opening it", async () => {
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  try {
    await action("copy-command").run(ctx);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(job.resume);
  } finally {
    vi.unstubAllGlobals();
  }
});
