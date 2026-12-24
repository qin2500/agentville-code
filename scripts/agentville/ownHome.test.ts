// oxlint-disable effecttsgo/node-builtin-import -- reads the checkout's files through git.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";

const REPO = NodePath.join(import.meta.dirname, "../..");

/** Files that name T3 Code's variable without choosing a folder by it. */
const ALLOWED = [
  // The setting's own description, and the notice that it is ignored.
  "docs/agentville/",
  "README.md",
  "packages/shared/src/agentvilleCodeIdentity.ts",
  // Reads which folder an installed background service holds; T3 Code's unit names it so.
  "apps/server/src/cloud/serviceProtocol.ts",
  // A comment.
  "apps/web/src/versionSkew.ts",
  ".cursor/rules/cursor-cloud.mdc",
];

// An upstream merge brings such lines in without a conflict, and each could put this app's data in
// T3 Code's folder.
it("reads no folder from T3CODE_HOME", () => {
  const found = NodeChildProcess.spawnSync(
    "git",
    [
      "grep",
      "-n",
      "--untracked",
      "T3CODE_HOME",
      "--",
      ".",
      ":!.repos",
      ":!apps/mobile",
      ":!packages/agentville-engine/upstream",
      ":!*.test.ts",
      ":!*.test.tsx",
    ],
    { cwd: REPO, encoding: "utf8" },
  );
  expect(found.stderr).toBe("");
  expect(
    found.stdout
      .split("\n")
      .filter((line) => line !== "" && !ALLOWED.some((file) => line.startsWith(file))),
    "Use AGENTVILLE_CODE_HOME on these lines. See Fork Isolation Defaults in docs/agentville/DEV.md.",
  ).toEqual([]);
});
