/**
 * The one Gemini account and its quota on a throwaway engine (never port 5275), with a fake `agy`.
 * The sign-in "terminal" is the fixture's recorder: nothing is opened and no Google call is made.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test beside a non-Effect engine.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { startDevEngine, type DevEngine } from "../terminal/testing/devEngine";

const isWindows = NodeOS.type() === "Windows_NT";
const RESET = "2099-01-01T00:00:00Z";
const usage = {
  command: {
    data: {
      groups: [
        {
          name: "Gemini models",
          buckets: [{ id: "gemini-5h", window: "5h", remaining_fraction: 0, reset_time: RESET }],
        },
      ],
    },
  },
};
let engine: DevEngine;
let dir: string;

beforeAll(async () => {
  dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avcode-agy-")));
  const agy = NodePath.join(dir, "agy");
  NodeFS.writeFileSync(
    agy,
    `#!${process.execPath}\nif (process.argv.includes("/usage")) console.log(${JSON.stringify(JSON.stringify(usage))});\nelse console.log(JSON.stringify({ type: "result", status: "SUCCESS", response: "ok" }));\n`,
    { mode: 0o755 },
  );
  engine = await startDevEngine({ AGENTVILLE_AGY_BIN: agy, AGENTVILLE_AGY_HOME: dir });
});
afterAll(async () => {
  await engine?.dispose();
  NodeFS.rmSync(dir, { recursive: true, force: true });
});

it.skipIf(isWindows)(
  "[parity:G4] signs in one Gemini account through agy and reports its quota stop",
  async () => {
    const post = async (path: string) =>
      (
        await engine.request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider: "gemini" }),
        })
      ).json();
    type Gemini = {
      byProvider: {
        gemini: { accounts: { id: string; label: string; signedIn: boolean }[]; adding: boolean };
      };
    };
    const gemini = async () =>
      ((await (await engine.request("/accounts")).json()) as Gemini).byProvider.gemini;
    expect((await gemini()).accounts).toEqual([]);

    expect(await post("/accounts/add/start")).toMatchObject({ command: "agy", opened: true });
    expect(engine.opened().at(-1)!.argv.at(-1)).toBe(NodePath.join(dir, "agy"));
    expect((await gemini()).adding).toBe(true);
    for (let round = 0; round < 2; round++) await post("/accounts/add/finish");
    expect(await gemini()).toMatchObject({
      adding: false,
      accounts: [{ id: "gemini-antigravity", label: "Google account", signedIn: true }],
    });

    const readings = (await (await engine.request("/accounts/usage?fresh=1")).json()) as {
      accounts: { id: string; fiveHour?: { used: number; out?: boolean; resetsAt: number } }[];
    };
    expect(readings.accounts.find((a) => a.id === "gemini-antigravity")?.fiveHour).toMatchObject({
      used: 100,
      out: true,
      resetsAt: Date.parse(RESET),
    });
  },
);
