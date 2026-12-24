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

/** Lines that name T3 Code's folder without keeping this app's data in it, by file. */
const ALLOWED_FOLDER: Readonly<Record<string, number>> = {
  // They refuse to write there.
  "apps/server/scripts/migrate-dev-db.ts": 1,
  "apps/server/scripts/t3-sqlite-state.ts": 1,
  "scripts/dev-runner.ts": 1,
  "scripts/seed-issue-21397.py": 2,
  "scripts/agentville/doctor.ts": 2,
  // Sessions that T3 Code's agents ran in its worktrees are not projects.
  "apps/server/src/project/AgentSessionScanner.ts": 1,
  // An ignored folder in this checkout, not in the home folder.
  ".devcontainer/devcontainer.json": 1,
  "scripts/e2e.config.ts": 1,
  "scripts/profile-startup.mjs": 1,
  "vite.config.ts": 1,
  // An example of a path in someone's repository.
  "packages/contracts/src/t3ProjectFile.ts": 1,
  // Test fixtures.
  "apps/web/test/fakeEnvironment.ts": 2,
  "packages/ssh/src/launcherTestHarness.ts": 2,
};

const EXCLUDED = [
  ":!.repos",
  ":!apps/mobile",
  ":!packages/agentville-engine/upstream",
  ":!*.test.ts",
  ":!*.test.tsx",
];

function grep(...args: ReadonlyArray<string>): ReadonlyArray<string> {
  const found = NodeChildProcess.spawnSync("git", ["grep", "--untracked", ...args, ...EXCLUDED], {
    cwd: REPO,
    encoding: "utf8",
  });
  expect(found.stderr).toBe("");
  return found.stdout.split("\n").filter((line) => line !== "");
}

// An upstream merge brings such lines in without a conflict, and each could put this app's data in
// T3 Code's folder.
it("reads no folder from T3CODE_HOME", () => {
  expect(
    grep("-n", "T3CODE_HOME", "--", ".").filter(
      (line) => !ALLOWED.some((file) => line.startsWith(file)),
    ),
    "Use AGENTVILLE_CODE_HOME on these lines. See Fork Isolation Defaults in docs/agentville/DEV.md.",
  ).toEqual([]);
});

it("names T3 Code's folder only where it is expected", () => {
  // `.t3` as a part of a path in a string: ".t3", "~/.t3/…" and `${home}/.t3/…`, but not t3.json.
  const lines = grep(
    "-nE",
    `["'\`/]\\.t3["'\`/]`,
    "--",
    "*.ts",
    "*.tsx",
    "*.mjs",
    "*.cjs",
    "*.js",
    "*.py",
    "*.sh",
    "*.json",
    // Agents' own instructions, and test suites for agents.
    ":!.agents",
    ":!evals",
  ).filter((line) => !/^[^:]+:\d+:\s*(?:\/\/|\*|\/\*)/u.test(line));
  const byFile = Object.groupBy(lines, (line) => line.slice(0, line.indexOf(":")));
  const extra = Object.entries(byFile)
    .filter(([file, found]) => found!.length !== (ALLOWED_FOLDER[file] ?? 0))
    .flatMap(([, found]) => found);
  expect(
    extra,
    "Use AGENTVILLE_CODE_HOME_DIR_NAME, or add the file to ALLOWED_FOLDER with its reason.",
  ).toEqual([]);
  // A search that finds nothing at all would pass above.
  expect(
    Object.keys(ALLOWED_FOLDER).filter((file) => !byFile[file]),
    "No longer found: remove it from ALLOWED_FOLDER, unless the search is broken.",
  ).toEqual([]);
});
