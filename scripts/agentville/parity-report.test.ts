// oxlint-disable effecttsgo/node-builtin-import -- read the canonical checklist fixture
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { parityReport } from "./parity-report.ts";

const checklist = NodeFS.readFileSync(
  new URL("../../docs/agentville/parity-checklist.md", import.meta.url),
  "utf8",
);
const entries: Parameters<typeof parityReport>[1] = JSON.parse(
  NodeFS.readFileSync(new URL("../../docs/agentville/parity-status.json", import.meta.url), "utf8"),
);
for (const id of Object.keys(entries)) entries[id] = { status: "todo", wp: "QA", evidence: [] };

it("counts all checklist items, including evidence and waivers", () => {
  const report = parityReport(checklist, {
    ...entries,
    A1: { status: "done", wp: "E2", evidence: ["scripts/agentville/parity-report.test.ts"] },
    C17: { status: "waived", wp: "VIL-B", evidence: [], waiver: "engine-v2 only" },
  });
  expect(report).toMatch(/Total\s+143\s+0\s+1\s+1\s+145/);
});

it("rejects missing IDs and unproven completion", () => {
  expect(() => parityReport(checklist, {})).toThrow("Missing A1");
  for (const evidence of [[], ["missing.test.ts"], [" "]]) {
    expect(() =>
      parityReport(checklist, { ...entries, A1: { status: "done", wp: "E2", evidence } }),
    ).toThrow(/A1 .*evidence/);
  }
});
