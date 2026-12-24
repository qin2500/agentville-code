/**
 * Runs the vendored engine's own test suite, unchanged. Extra arguments are test files
 * (relative to `upstream/`); with none, every `upstream/test/*.test.mjs` runs.
 *
 * The suite runs from a throwaway git checkout of `upstream/`: the updater tests need the engine
 * to be its own repository, and nothing gets written into the vendored tree.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

// Upstream tests that fail on the pinned commit, by exact name. Recheck on every engine update.
const KNOWN_FAILING = [
  // Its look comes too late on a fast disk; the engine is right (restarts at 0, 0, 3.05 and 10 min). Out again with the next pin.
  "the guard lets a job through at once when it has stopped (failed or on a limit) since its last restart",
];

const files = process.argv.slice(2);
const upstream = NodeURL.fileURLToPath(new URL("../upstream/", import.meta.url));
const temp = NodeFS.realpathSync(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avcode-engine-test-")),
);
const checkout = NodePath.join(temp, "agentville");
const home = NodePath.join(temp, "home");

// A throwaway home and no inherited engine settings, so no test reads or writes the real
// ~/.claude or ~/.config/agentville, or talks to a running engine.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(AGENTVILLE_|VILLAGE_|GIT_|XDG_CONFIG_HOME$|CLAUDE_CONFIG_DIR$)/.test(name),
  ),
);
Object.assign(env, { HOME: home, USERPROFILE: home });

function run(command, args) {
  return NodeChildProcess.spawnSync(command, args, { cwd: checkout, env, stdio: "inherit" }).status;
}

let status = 1;
try {
  NodeFS.mkdirSync(home);
  NodeFS.cpSync(upstream, checkout, {
    recursive: true,
    filter: (source) => NodePath.basename(source) !== "node_modules",
  });
  // pnpm installs beside `upstream/`; some tests read `node_modules` by path.
  linkPackages(
    NodeURL.fileURLToPath(new URL("../node_modules", import.meta.url)),
    NodePath.join(checkout, "node_modules"),
  );
  const identity = ["-c", "user.name=test", "-c", "user.email=test@invalid"];
  const steps = [
    ["git", ["init", "--quiet", "--initial-branch=main"]],
    ["git", ["add", "--all"]],
    ["git", [...identity, "commit", "--quiet", "--message=vendored engine"]],
    // What upstream's `pretest` script does.
    [process.execPath, ["tools/mods-index.mjs"]],
    [
      process.execPath,
      [
        "--test",
        "--test-concurrency=2",
        ...KNOWN_FAILING.map(
          (name) => `--test-skip-pattern=^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        ),
        ...(files.length > 0 ? files : testFiles()),
      ],
    ],
  ];
  for (const [command, args] of steps) {
    status = run(command, args) ?? 1;
    if (status !== 0) break;
  }
} finally {
  NodeFS.rmSync(temp, { recursive: true, force: true });
}
process.exit(status);

/**
 * Links each installed package by its real path. One link to the whole folder breaks on Windows:
 * pnpm's own links are relative, and Windows resolves those from the junction, not its target.
 */
function linkPackages(from, to) {
  NodeFS.mkdirSync(to);
  for (const name of NodeFS.readdirSync(from)) {
    if (name.startsWith(".")) continue;
    const [source, target] = [NodePath.join(from, name), NodePath.join(to, name)];
    if (name.startsWith("@")) linkPackages(source, target);
    else NodeFS.symlinkSync(NodeFS.realpathSync(source), target, "junction");
  }
}

function testFiles() {
  return NodeFS.readdirSync(NodePath.join(checkout, "test"))
    .filter((name) => name.endsWith(".test.mjs"))
    .map((name) => `test/${name}`);
}
