import type { EngineStatus } from "@t3tools/agentville-contracts";
import { expect, it } from "vite-plus/test";

import { engineProblem } from "./engineProblem";

const refused = (code: string, holder?: unknown): EngineStatus => ({
  health: "refused",
  engine: {
    engine: "agentville",
    state: "refused",
    version: "1.0.0",
    apiVersion: 1,
    owner: "agentville",
    pid: 7,
    port: 5275,
    startedAt: 0,
    features: [],
    refusal: { code, message: "raw", ...(holder === undefined ? {} : { holder }) },
  },
});
const taken = (
  health: "refused" | "down",
  name: string | null,
  pid: number | null,
): EngineStatus => ({ engine: null, health, portHolder: { port: 5275, name, pid } });
const says = (status: EngineStatus) => {
  const problem = engineProblem(status);
  return problem && `${problem.title} ${problem.step}`;
};

it("gives each reason one next step, with the program and process as far as known", () => {
  const needs = "Another program has port 5275, which the Agentville engine needs.";
  expect(says(taken("refused", "python3", 42))).toBe(
    `${needs} Quit python3 (process 42). The engine then starts by itself.`,
  );
  expect(says(taken("refused", null, 42))).toBe(
    `${needs} Quit process 42. The engine then starts by itself.`,
  );
  expect(says(taken("refused", null, null))).toBe(
    `${needs} Quit that program. The engine then starts by itself.`,
  );
  expect(says(taken("down", "node", 42))).toBe(
    "The program on port 5275 doesn't answer: node (process 42). If it isn't the Agentville engine, quit it. The engine then starts by itself.",
  );
  expect(says(refused("locked", { pid: 99 }))).toBe(
    "Another Agentville engine is already running (process 99). Quit that one. This engine then starts by itself.",
  );
  expect(says(refused("locked"))).toContain("Another Agentville engine is already running.");
  expect(says(refused("newer-data"))).toBe(
    "A newer version of Agentville wrote this data. Update Agentville Code, then restart its engine.",
  );
});

it("says nothing without a cause it knows, and never the engine's own words", () => {
  expect(engineProblem({ engine: null, health: "down" })).toBeNull();
  expect(engineProblem(refused("something-new"))).toBeNull();
});
