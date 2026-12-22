/**
 * Fails unless `upstream/` is exactly the tree of the commit in UPSTREAM-PIN: no local edits,
 * additions or deletions, committed or not. Ignored files (node_modules, generated) don't count.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const REPOSITORY = "https://github.com/qin2500/agentville.git";
const PREFIX = "packages/agentville-engine/upstream";

const pin = NodeFS.readFileSync(new URL("../UPSTREAM-PIN", import.meta.url), "utf8").trim();
if (!/^[0-9a-f]{40}$/.test(pin)) fail(`UPSTREAM-PIN must hold one full commit id, not "${pin}".`);

const root = git(["rev-parse", "--show-toplevel"], {
  cwd: NodeURL.fileURLToPath(new URL(".", import.meta.url)),
});
const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avcode-vendor-"));
let problem;
try {
  const pinned = pinnedRepository();
  // Stage the working copy into a throwaway index, leaving the real one alone.
  const index = NodePath.join(temp, "index");
  const env = { ...process.env, GIT_INDEX_FILE: index };
  git(["read-tree", "HEAD"], { cwd: root, env });
  git(["add", "--all", "--", PREFIX], { cwd: root, env });
  const actual = git(["write-tree", `--prefix=${PREFIX}/`], { cwd: root, env });
  const expected = git(["rev-parse", `${pin}^{tree}`], { cwd: pinned });
  if (actual !== expected) {
    // The pinned tree may only exist in the temporary clone, so compare file listings.
    const want = listing(pinned, expected);
    const got = listing(root, actual);
    const changed = [...new Set([...want.keys(), ...got.keys()])]
      .filter((path) => want.get(path) !== got.get(path))
      .sort();
    problem =
      `${PREFIX} differs from ${pin} in ${changed.length} file(s):\n` +
      changed
        .slice(0, 20)
        .map((path) => `  ${path}`)
        .join("\n") +
      "\nChange the engine in the Agentville repository, then update the pin (see README.md).";
  }
} finally {
  NodeFS.rmSync(temp, { recursive: true, force: true });
}
if (problem) fail(problem);
console.log(`vendor-check: ${PREFIX} matches ${pin}`);

/** The repository holding the pinned commit: this one, or a shallow fetch into a temp dir. */
function pinnedRepository() {
  const local = NodeChildProcess.spawnSync("git", ["cat-file", "-e", `${pin}^{commit}`], {
    cwd: root,
  });
  if (local.status === 0) return root;
  const clone = NodePath.join(temp, "pinned.git");
  git(["init", "--quiet", "--bare", clone]);
  git(["fetch", "--quiet", "--depth=1", REPOSITORY, pin], { cwd: clone });
  return clone;
}

function listing(cwd, tree) {
  const entries = git(["ls-tree", "-r", "-z", tree], { cwd }).split("\0").filter(Boolean);
  return new Map(entries.map((entry) => entry.split("\t").reverse()));
}

function git(args, options) {
  return NodeChildProcess.execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  }).trim();
}

function fail(message) {
  console.error(`vendor-check: ${message}`);
  process.exit(1);
}
