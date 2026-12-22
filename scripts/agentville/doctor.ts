#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Standalone diagnostic CLI runs directly under Node.
// oxlint-disable t3code/no-global-process-runtime -- Standalone diagnostic CLI reads host env and process state directly.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { DEFAULT_TELEMETRY_TIER } from "@t3tools/contracts";
import {
  AGENTVILLE_CODE_CLI_NAME,
  AGENTVILLE_CODE_DESKTOP_APP_ID,
  AGENTVILLE_CODE_HOME_DIR_NAME,
  AGENTVILLE_CODE_URL_SCHEME,
} from "@t3tools/shared/agentvilleCodeIdentity";
import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";

interface CheckResult {
  readonly name: string;
  readonly status: "ok" | "warn" | "fail";
  readonly detail: string;
}

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");
const VITE_PLUS_BIN = NodePath.join(NodeOS.homedir(), ".local", "share", "vite-plus", "bin");
const LEGACY_ENGINE_HOST = "127.0.0.1";
const LEGACY_ENGINE_PORT = 5275;
const MIN_RECOMMENDED_FREE_GIB = 10;

function readExpectedNodeVersion(): string {
  try {
    const pkg = JSON.parse(
      NodeFS.readFileSync(NodePath.join(REPO_ROOT, "package.json"), "utf8"),
    ) as { readonly engines?: { readonly node?: string } };
    return pkg.engines?.node ?? "26";
  } catch {
    return "26";
  }
}

function runCommand(
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env?: NodeJS.ProcessEnv },
): { readonly ok: boolean; readonly stdout: string; readonly stderr: string } {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: "utf8",
    timeout: 10_000,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function resolveVpBinary(): string | null {
  const onPath = runCommand("vp", ["--version"], { cwd: REPO_ROOT });
  if (onPath.ok) return "vp";
  const candidate = NodePath.join(VITE_PLUS_BIN, process.platform === "win32" ? "vp.exe" : "vp");
  if (NodeFS.existsSync(candidate)) return candidate;
  return null;
}

function stripVitePlusFromPath(rawPath: string | undefined): string {
  const sep = process.platform === "win32" ? ";" : ":";
  return (rawPath ?? "")
    .split(sep)
    .filter((entry) => {
      const normalized = entry.replace(/[\\/]+$/u, "");
      return (
        normalized.length > 0 &&
        !normalized.includes(".local/share/vite-plus") &&
        !normalized.includes(".local\\share\\vite-plus")
      );
    })
    .join(sep);
}

function isUnderLegacyT3Home(candidatePath: string, homeDir: string): boolean {
  const legacyRoot = NodePath.resolve(homeDir, ".t3");
  const resolved = NodePath.resolve(candidatePath);
  return resolved === legacyRoot || resolved.startsWith(`${legacyRoot}${NodePath.sep}`);
}

function checkPortInUse(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = NodeNet.createConnection({ host, port });
    const done = (inUse: boolean) => {
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(1_000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function main(): Promise<void> {
  const results: Array<CheckResult> = [];
  const expectedNode = readExpectedNodeVersion();
  const expectedMajor = expectedNode.split(".")[0] ?? "26";

  // 1. Vite+ (vp)
  const vpBin = resolveVpBinary();
  if (vpBin === null) {
    results.push({
      name: "vp",
      status: "fail",
      detail: `not found on PATH or at ${VITE_PLUS_BIN}. Run: export PATH="$HOME/.local/share/vite-plus/bin:$PATH"`,
    });
  } else {
    const version = runCommand(vpBin, ["--version"], { cwd: REPO_ROOT });
    const onPath = vpBin === "vp";
    results.push({
      name: "vp",
      status: version.ok ? (onPath ? "ok" : "warn") : "fail",
      detail: version.ok
        ? onPath
          ? (version.stdout.split("\n")[0] ?? "available")
          : `${version.stdout.split("\n")[0] ?? "available"} (not on PATH; add $HOME/.local/share/vite-plus/bin to PATH)`
        : `failed to run ${vpBin}: ${version.stderr || "unknown error"}`,
    });
  }

  // 2. Node inside repo (managed by vp)
  if (vpBin === null) {
    results.push({
      name: "node (inside repo)",
      status: "fail",
      detail: "skipped because vp is unavailable",
    });
  } else {
    const insideEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${VITE_PLUS_BIN}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
    };
    const inside = runCommand(vpBin, ["exec", "node", "-v"], { cwd: REPO_ROOT, env: insideEnv });
    const version = inside.stdout.split("\n").at(-1)?.trim() ?? "";
    const major = Number(/^v(\d+)\./.exec(version)?.[1] ?? "0");
    const matchesMajor = version.startsWith(`v${expectedMajor}.`);
    const supportedFallback = major >= 22;
    results.push({
      name: "node (inside repo)",
      status: !inside.ok || !supportedFallback ? "fail" : matchesMajor ? "ok" : "warn",
      detail: inside.ok
        ? matchesMajor
          ? `${version} (matches package.json engines.node ${expectedNode})`
          : `${version} (package.json pins ${expectedNode}; vp may be in system_first mode)`
        : `failed via vp exec node -v: ${inside.stderr || "unknown error"}`,
    });
  }

  // 3. System Node outside repo
  const outsideEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: stripVitePlusFromPath(process.env.PATH),
  };
  const outside = runCommand("node", ["-v"], { cwd: NodeOS.tmpdir(), env: outsideEnv });
  const outsideVersion = outside.stdout.split("\n")[0]?.trim() ?? "";
  results.push({
    name: "node (outside repo)",
    status: outside.ok ? (outsideVersion.startsWith(`v${expectedMajor}.`) ? "warn" : "ok") : "warn",
    detail: outside.ok
      ? `${outsideVersion}${outsideVersion.startsWith(`v${expectedMajor}.`) ? " (matches repo Node; ensure system Node was not overwritten)" : " (system Node preserved)"}`
      : "system node not found on non-vp PATH",
  });

  // 4. Free disk space
  try {
    const stat = NodeFS.statfsSync(REPO_ROOT);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    const freeGiB = freeBytes / 1024 ** 3;
    results.push({
      name: "free disk",
      status: freeGiB >= MIN_RECOMMENDED_FREE_GIB ? "ok" : freeGiB >= 3 ? "warn" : "fail",
      detail: `${freeGiB.toFixed(1)} GiB available on repo filesystem`,
    });
  } catch (error) {
    results.push({
      name: "free disk",
      status: "warn",
      detail: `could not inspect free disk space: ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  // 5. Legacy Agentville engine port 5275
  const enginePortInUse = await checkPortInUse(LEGACY_ENGINE_HOST, LEGACY_ENGINE_PORT);
  results.push({
    name: `port ${LEGACY_ENGINE_PORT} (legacy Agentville engine)`,
    status: "ok",
    detail: enginePortInUse
      ? "in use (expected when legacy Agentville engine is running)"
      : "not listening (legacy Agentville engine is stopped)",
  });

  // 6. Default path and outbound isolation
  const homeDir = NodeOS.homedir();
  const defaultPaths = [
    ["home dir", NodePath.join(homeDir, AGENTVILLE_CODE_HOME_DIR_NAME)],
    ["dev state dir", NodePath.join(homeDir, AGENTVILLE_CODE_HOME_DIR_NAME, "dev")],
    ["userdata dir", NodePath.join(homeDir, AGENTVILLE_CODE_HOME_DIR_NAME, "userdata")],
    ["frontend keys dir", NodePath.join(homeDir, AGENTVILLE_CODE_HOME_DIR_NAME, "frontend-keys")],
    ["worktree home", NodePath.join(REPO_ROOT, AGENTVILLE_CODE_HOME_DIR_NAME)],
  ] as const;

  const leakingPaths = defaultPaths.filter(([, candidate]) =>
    isUnderLegacyT3Home(candidate, homeDir),
  );
  const outboundLeaks: Array<string> = [];
  if (DEFAULT_HOSTED_APP_URL.includes("t3.codes")) {
    outboundLeaks.push(`DEFAULT_HOSTED_APP_URL=${DEFAULT_HOSTED_APP_URL}`);
  }
  if (DEFAULT_TELEMETRY_TIER !== "off") {
    outboundLeaks.push(`DEFAULT_TELEMETRY_TIER=${DEFAULT_TELEMETRY_TIER}`);
  }
  if (String(AGENTVILLE_CODE_HOME_DIR_NAME) === ".t3") {
    outboundLeaks.push("AGENTVILLE_CODE_HOME_DIR_NAME=.t3");
  }

  results.push({
    name: "isolation defaults",
    status: leakingPaths.length === 0 && outboundLeaks.length === 0 ? "ok" : "fail",
    detail:
      leakingPaths.length === 0 && outboundLeaks.length === 0
        ? `home=~/${AGENTVILLE_CODE_HOME_DIR_NAME}, appId=${AGENTVILLE_CODE_DESKTOP_APP_ID}, scheme=${AGENTVILLE_CODE_URL_SCHEME}://, cli=${AGENTVILLE_CODE_CLI_NAME}, telemetry=${DEFAULT_TELEMETRY_TIER}, hostedUrl=${DEFAULT_HOSTED_APP_URL || "(off)"}`
        : [
            ...leakingPaths.map(([label, path]) => `${label} resolves under ~/.t3 (${path})`),
            ...outboundLeaks,
          ].join("; "),
  });

  for (const item of results) {
    const tag = item.status === "ok" ? "[OK]  " : item.status === "warn" ? "[WARN]" : "[FAIL]";
    process.stdout.write(`${tag} ${item.name}: ${item.detail}\n`);
  }

  const failed = results.some((item) => item.status === "fail");
  process.exitCode = failed ? 1 : 0;
}

await main();
