/**
 * Keeps a launched engine away from the real Claude, Codex and Gemini setup. By default every home
 * the engine reads is a subfolder of the data dir and upstream's test mode is on, which is its own
 * switch for: file credentials instead of the keychain, no account or agent actions, no network
 * sign-in. See README.md.
 */
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const LIVE_PORT = 5275;

// Everything else is dropped, so no inherited AGENTVILLE_*, CLAUDE_*, CODEX_* or XDG_* leaks in.
// AGENTVILLE_SAMPLE_MS must stay out: in test mode it re-enables the samplers and DNS auto-heal.
const KEPT = [
  "AGENTVILLE_PORT",
  "AGENTVILLE_ENGINE_BRIDGE",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TZ",
  "TMPDIR",
  "TEMP",
  "TMP",
  "USER",
  "LOGNAME",
  "SystemRoot",
  "ComSpec",
  "PATHEXT",
];

export function isolatedEnv(env, dataDir) {
  const data = NodePath.resolve(dataDir);
  const inData = (...parts) => NodePath.join(data, ...parts);
  return {
    ...Object.fromEntries(KEPT.flatMap((key) => (env[key] ? [[key, env[key]]] : []))),
    // System folders only, so a user-installed `claude`, `codex` or `agy` is never found.
    PATH: env.SystemRoot
      ? NodePath.join(env.SystemRoot, "System32")
      : "/usr/bin:/bin:/usr/sbin:/sbin",
    AGENTVILLE_DATA_DIR: data,
    HOME: inData("home"),
    USERPROFILE: inData("home"),
    APPDATA: inData("home", "AppData", "Roaming"),
    LOCALAPPDATA: inData("home", "AppData", "Local"),
    XDG_CONFIG_HOME: inData("home", ".config"),
    XDG_RUNTIME_DIR: inData("run"),
    CLAUDE_CONFIG_DIR: inData("claude"),
    AGENTVILLE_CLAUDE_HOME: inData("claude"),
    CODEX_HOME: inData("codex"),
    AGENTVILLE_CODEX_HOME: inData("codex"),
    AGENTVILLE_AGY_HOME: inData("home"),
    // Without this the engine looks for agents' sockets in the shared /tmp folders.
    AGENTVILLE_FLEET_SOCKET_ROOT: inData("run", "sockets"),
    AGENTVILLE_CREDENTIALS: "file",
    AGENTVILLE_TEST: "1",
  };
}

/** The engine installs its skills at startup and has no off switch, but never replaces a folder it did not write. */
export function blockSkillInstall(claudeHome, bundledSkills) {
  for (const entry of NodeFS.readdirSync(bundledSkills, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      NodeFS.mkdirSync(NodePath.join(claudeHome, "skills", entry.name), { recursive: true });
    }
  }
}

/** Follows symlinks as far as the path exists. */
function realPath(path) {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    const parent = NodePath.dirname(path);
    return parent === path ? path : NodePath.join(realPath(parent), NodePath.basename(path));
  }
}

const within = (path, folder) => {
  const relative = NodePath.relative(folder, path);
  return !relative.startsWith("..") && !NodePath.isAbsolute(relative);
};

/** Why `dataDir` can't hold an isolated engine, or null. */
export function dataDirProblem(dataDir, homes = [NodeOS.homedir(), NodeOS.userInfo().homedir]) {
  const data = realPath(NodePath.resolve(dataDir));
  for (const home of homes.map(realPath)) {
    const taken = [".claude", ".codex", ".gemini", NodePath.join(".config", "agentville")]
      .map((name) => NodePath.join(home, name))
      .find((folder) => within(data, folder));
    if (taken || within(home, data)) {
      return `AGENTVILLE_DATA_DIR ${data} is part of the real setup; use a separate folder.`;
    }
  }
  return null;
}

export function portAnswers(port) {
  return new Promise((resolve) => {
    const socket = NodeNet.connect({ port, host: "127.0.0.1" });
    const done = (answered) => {
      socket.destroy();
      resolve(answered);
    };
    socket.setTimeout(2000, () => done(true));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** Why a real-home engine must not start, or null. */
export async function realHomeProblem(port, answers = portAnswers) {
  if (Number(port) !== LIVE_PORT || !(await answers(LIVE_PORT))) return null;
  return `Something already answers on port ${LIVE_PORT}; stop the running engine first.`;
}
