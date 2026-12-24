import { expect, it, vi } from "vite-plus/test";
import type { Agent } from "@t3tools/agentville-client";
import actions from "../registry/agentActions/act-jobs";
import { replaySnapshot } from "../village/replay.fixture";
import { villageStore } from "../village/store";
import { useLaunch } from "./actions";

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

/** Puts one engine poll with this agent into the real store. */
async function poll(agent: Agent, running: string[] = []) {
  const snapshot = {
    ...replaySnapshot(),
    agents: [agent],
    open: { terminal: "Example" },
    term: { available: true, running, plain: [] },
  };
  using _engine = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json(snapshot));
  const previous = villageStore.getState().updatedAt;
  const unsubscribe = villageStore.subscribe(() => {});
  await vi.waitFor(() => expect(villageStore.getState().snapshot?.agents[0]).toEqual(agent));
  await vi.waitFor(() => expect(villageStore.getState().updatedAt).not.toBe(previous));
  unsubscribe();
}

it("[parity:B3] [parity:B4] [parity:B5] keeps job actions behind review and excludes owned threads", async () => {
  for (const id of ["stop", "fork", "bypass"]) {
    expect(action(id).when(ctx)).toBe(true);
    expect(action(id).when({ ...ctx, agent: { ...job, owner: "t3" } })).toBe(false);
  }
  for (const kind of ["stop", "fork", "bypass"]) {
    await action(kind).run(ctx);
    expect(useLaunch.getState().request).toEqual({ kind, agent: job });
    useLaunch.setState({ request: null });
  }
  expect(
    action("bypass").when({ ...ctx, agent: { ...job, permissionMode: "bypassPermissions" } }),
  ).toBe(false);
  // A running session is offered it too: the engine says how to stop one.
  expect(action("stop").when({ ...ctx, agent: { ...job, kind: "session", live: true } })).toBe(
    true,
  );
  expect(action("stop").when({ ...ctx, agent: { ...job, bucket: "resting", live: false } })).toBe(
    false,
  );
});

it("[parity:B6] checks current state again after the menu opens", async () => {
  const open = action("open-external");
  await poll(job);
  expect(open.when(ctx)).toBe(true);
  expect(open.blocked?.(ctx)).toBeNull();
  // In the built-in terminal it stays in the menu and says why.
  await poll(job, [job.id]);
  expect(open.when(ctx)).toBe(true);
  expect(open.blocked?.(ctx)).toContain("built-in terminal");
  for (const [agent, running] of [
    [{ ...job, reopened: "elsewhere" }, []],
    [job, [job.id]],
    [job, []],
  ] as const) {
    await poll(agent, [...running]);
    using send = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    await open.run(ctx);
    if (agent === job && !running.length)
      expect(send).toHaveBeenCalledExactlyOnceWith(
        "/api/agentville/open/claude-code%3Aexample",
        expect.objectContaining({ method: "POST", body: "{}" }),
      );
    else expect(send).not.toHaveBeenCalled();
  }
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
