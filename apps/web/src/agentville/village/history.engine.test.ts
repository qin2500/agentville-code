/** The village's PR history comes from the engine: it must outlive the files that named the PR. */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test against a throwaway engine process.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { startDevEngine, type DevEngine } from "../terminal/testing/devEngine";

let engine: DevEngine;
beforeAll(async () => {
  engine = await startDevEngine();
});
afterAll(async () => {
  await engine?.dispose();
});

interface Snapshot {
  agents: Array<{ id: string; project: string }>;
  projects: Array<{ name: string; prs: Array<{ href: string; agentIds: string[] }> }>;
}
const snapshot = async () => (await (await engine.request("/agents")).json()) as Snapshot;
const history = async (href: string) =>
  (await snapshot()).projects.flatMap((p) => p.prs).find((pr) => pr.href === href);

it("[parity:C8] keeps a PR's building after the agent's files are gone and the engine restarts", async () => {
  const shipped = "https://github.com/example/demo-app/pull/99";
  const agentId = "claude-code:" + engine.ids.leadDone;
  await expect.poll(async () => (await history(shipped))?.agentIds).toEqual([agentId]);
  const session = engine.ids.leadDone!;
  const claudeHome = engine.env.AGENTVILLE_CLAUDE_HOME!;
  let removed = 0;
  for (const entry of NodeFS.readdirSync(claudeHome, { recursive: true })) {
    const path = String(entry);
    const name = NodePath.basename(path);
    // The transcript (or its folder) and the job folder of this one agent.
    if (name.startsWith(session) || name === session.slice(0, 8)) {
      NodeFS.rmSync(NodePath.join(claudeHome, path), { recursive: true, force: true });
      removed++;
    }
  }
  expect(removed).toBeGreaterThan(0);
  await engine.stop();
  await engine.restart();
  expect((await snapshot()).agents.map((a) => a.id)).not.toContain(agentId);
  expect((await history(shipped))?.agentIds).toEqual([]);
});
