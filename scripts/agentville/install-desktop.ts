#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Standalone desktop installer CLI runs directly under Node.
// oxlint-disable t3code/no-global-process-runtime -- Standalone CLI inspects host platform, env, and argv directly.
/**
 * Ad-hoc sign and install the built macOS Agentville Code app into `~/Applications` (parity I8).
 * On Windows, `windows.ts` installs it for the current user.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { AGENTVILLE_CODE_PRODUCT_NAME } from "@t3tools/shared/agentvilleCodeIdentity";

import { buildEnv, installWindowsApp } from "./windows.ts";

export const DEFAULT_APP_BUNDLE_NAME = `${AGENTVILLE_CODE_PRODUCT_NAME}.app`;
const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");

export interface InstallDesktopOptions {
  readonly appPath?: string;
  readonly searchDirs?: ReadonlyArray<string>;
  readonly installDir?: string;
  readonly build?: boolean;
  readonly sign?: boolean;
  readonly dryRun?: boolean;
  readonly json?: boolean;
  readonly help?: boolean;
}

export interface PlannedCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd?: string;
}

export interface DesktopInstallPlan {
  readonly platform: NodeJS.Platform;
  readonly dryRun: boolean;
  readonly buildFirst: boolean;
  readonly sign: boolean;
  readonly sourceAppPath: string;
  readonly destinationAppPath: string;
  readonly installDir: string;
  readonly defaultAppAsarPath: string;
  /** Records `repoRoot` in the bundle so the app knows which checkout to update (I10). */
  readonly repoRoot: string;
  readonly commands: ReadonlyArray<PlannedCommand>;
}

export interface CommandRunnerResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type CommandRunner = (
  command: string,
  args: ReadonlyArray<string>,
  options?: { readonly cwd?: string; readonly env?: Record<string, string> },
) => CommandRunnerResult;

export interface RunDesktopInstallResult {
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly plan: DesktopInstallPlan;
  readonly executed: ReadonlyArray<PlannedCommand>;
  readonly removedDefaultAppAsar: boolean;
}

function defaultMacInstallDir(homeDir = NodeOS.homedir()): string {
  return NodePath.join(homeDir, "Applications");
}

function expandTilde(rawPath: string, homeDir: string): string {
  if (rawPath === "~") return homeDir;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return NodePath.join(homeDir, rawPath.slice(2));
  }
  return rawPath;
}

/** Recursively finds a built `.app` bundle matching `bundleName` under `dir`. */
export function findBuiltMacApp(dir: string, bundleName = DEFAULT_APP_BUNDLE_NAME): string | null {
  if (!NodeFS.existsSync(dir)) return null;
  let entries: NodeFS.Dirent[];
  try {
    entries = NodeFS.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = NodePath.join(dir, entry.name);
    if (entry.name === bundleName) return candidate;
    if (!entry.name.endsWith(".app")) {
      const nested = findBuiltMacApp(candidate, bundleName);
      if (nested !== null) return nested;
    }
  }
  return null;
}

function assertValidMacAppBundle(appPath: string): void {
  const base = NodePath.basename(appPath);
  if (!base.endsWith(".app") || base === ".app") {
    throw new Error(`Expected a macOS .app bundle path, got: ${appPath}`);
  }
  const stat = NodeFS.statSync(appPath, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) {
    throw new Error(`App bundle does not exist or is not a directory: ${appPath}`);
  }
  const infoPlist = NodePath.join(appPath, "Contents", "Info.plist");
  if (!NodeFS.existsSync(infoPlist)) {
    throw new Error(`App bundle is missing Contents/Info.plist: ${appPath}`);
  }
}

export function planDesktopInstall(
  options: InstallDesktopOptions,
  context: {
    readonly platform?: NodeJS.Platform;
    readonly homeDir?: string;
    readonly repoRoot?: string;
    readonly arch?: string;
  } = {},
): DesktopInstallPlan {
  const platform = context.platform ?? process.platform;
  const homeDir = context.homeDir ?? NodeOS.homedir();
  const repoRoot = context.repoRoot ?? REPO_ROOT;
  const arch = context.arch ?? process.arch;
  const dryRun = options.dryRun === true;
  const buildFirst = options.build === true;
  const sign = options.sign !== false;

  if (platform !== "darwin") {
    throw new Error(
      `install-desktop.ts installs ad-hoc signed macOS .app bundles; unsupported platform '${platform}'.`,
    );
  }

  const installDir = NodePath.resolve(
    options.installDir ? expandTilde(options.installDir, homeDir) : defaultMacInstallDir(homeDir),
  );

  let sourceAppPath: string | null = options.appPath
    ? NodePath.resolve(expandTilde(options.appPath, homeDir))
    : null;

  if (sourceAppPath === null) {
    const searchDirs = options.searchDirs ?? [
      NodePath.join(repoRoot, "release"),
      NodePath.join(repoRoot, "dist-app"),
    ];
    for (const dir of searchDirs) {
      const found = findBuiltMacApp(dir);
      if (found !== null) {
        sourceAppPath = found;
        break;
      }
    }
  }

  if (sourceAppPath === null) {
    // Nothing to find before the first build, so plan for where the build will put it.
    if (buildFirst) {
      const macDir = arch === "arm64" ? "mac-arm64" : "mac";
      sourceAppPath = NodePath.join(repoRoot, "release", macDir, DEFAULT_APP_BUNDLE_NAME);
    } else {
      throw new Error(
        `Could not locate ${DEFAULT_APP_BUNDLE_NAME}. Pass --app <path> or --build (or build first with vp run dist:desktop:artifact -- --platform mac --target dir).`,
      );
    }
  }

  if (!buildFirst) {
    assertValidMacAppBundle(sourceAppPath);
  }

  const bundleName = NodePath.basename(sourceAppPath);
  if (!bundleName.endsWith(".app") || bundleName === ".app") {
    throw new Error(`Expected a macOS .app bundle name, got: ${bundleName}`);
  }
  const destinationAppPath = NodePath.join(installDir, bundleName);
  const relativeDest = NodePath.relative(installDir, destinationAppPath);
  if (relativeDest === "" || relativeDest.startsWith("..") || NodePath.isAbsolute(relativeDest)) {
    throw new Error(
      `Refusing to install outside target directory ${installDir}: ${destinationAppPath}`,
    );
  }

  const defaultAppAsarPath = NodePath.join(
    sourceAppPath,
    "Contents",
    "Resources",
    "default_app.asar",
  );

  const commands: PlannedCommand[] = [];
  if (buildFirst) {
    commands.push({
      command: "node",
      args: [
        NodePath.join(repoRoot, "scripts", "build-desktop-artifact.ts"),
        "--platform",
        "mac",
        "--target",
        "dir",
      ],
      cwd: repoRoot,
    });
  }
  if (sign) {
    commands.push({
      command: "codesign",
      args: ["--force", "--deep", "--sign", "-", sourceAppPath],
    });
  }
  commands.push({
    command: "ditto",
    args: [sourceAppPath, destinationAppPath],
  });
  if (sign) {
    commands.push({
      command: "codesign",
      args: ["--verify", "--deep", "--strict", destinationAppPath],
    });
  }

  return {
    platform,
    dryRun,
    buildFirst,
    sign,
    sourceAppPath,
    destinationAppPath,
    installDir,
    defaultAppAsarPath,
    repoRoot,
    commands,
  };
}

// Inside the bundle, and written before signing so the signature covers it.
function writeRepoPath(plan: DesktopInstallPlan): void {
  const resources = NodePath.join(plan.sourceAppPath, "Contents", "Resources");
  NodeFS.mkdirSync(resources, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(resources, "agentville-repo-path"), `${plan.repoRoot}\n`);
}

const defaultCommandRunner: CommandRunner = (command, args, options) => {
  const result = NodeChildProcess.spawnSync(command, [...args], {
    cwd: options?.cwd,
    env: { ...process.env, ...options?.env },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
};

export function runDesktopInstall(
  options: InstallDesktopOptions,
  deps: {
    readonly platform?: NodeJS.Platform;
    readonly homeDir?: string;
    readonly repoRoot?: string;
    readonly arch?: string;
    readonly runCommand?: CommandRunner;
  } = {},
): RunDesktopInstallResult {
  const plan = planDesktopInstall(options, deps);
  if (plan.dryRun) {
    return {
      ok: true,
      dryRun: true,
      plan,
      executed: [],
      removedDefaultAppAsar: false,
    };
  }

  const runCommand = deps.runCommand ?? defaultCommandRunner;
  const executed: PlannedCommand[] = [];
  let removedDefaultAppAsar = false;

  for (const step of plan.commands) {
    if (step.command === "codesign" && step.args[0] === "--force") {
      if (NodeFS.existsSync(plan.defaultAppAsarPath)) {
        NodeFS.rmSync(plan.defaultAppAsarPath, { force: true });
        removedDefaultAppAsar = true;
      }
      assertValidMacAppBundle(plan.sourceAppPath);
      writeRepoPath(plan);
    }
    if (step.command === "ditto") {
      if (!plan.sign && NodeFS.existsSync(plan.defaultAppAsarPath)) {
        NodeFS.rmSync(plan.defaultAppAsarPath, { force: true });
        removedDefaultAppAsar = true;
      }
      assertValidMacAppBundle(plan.sourceAppPath);
      if (!plan.sign) writeRepoPath(plan);
      NodeFS.mkdirSync(plan.installDir, { recursive: true });
      NodeFS.rmSync(plan.destinationAppPath, { recursive: true, force: true });
    }

    const result = runCommand(
      step.command,
      step.args,
      step.cwd !== undefined
        ? { cwd: step.cwd, env: buildEnv(runCommand("cargo", ["--version"]).ok) }
        : undefined,
    );
    executed.push(step);
    if (!result.ok) {
      const detail =
        result.stderr.trim() || result.stdout.trim() || `exit ${String(result.status)}`;
      throw new Error(`${step.command} ${step.args.join(" ")} failed: ${detail}`);
    }
  }

  return {
    ok: true,
    dryRun: false,
    plan,
    executed,
    removedDefaultAppAsar,
  };
}

export function parseInstallDesktopArgs(argv: ReadonlyArray<string>): InstallDesktopOptions {
  let appPath: string | undefined;
  let installDir: string | undefined;
  let build = false;
  let sign = true;
  let dryRun = false;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--build") {
      build = true;
    } else if (arg === "--no-sign") {
      sign = false;
    } else if (arg === "--app") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) throw new Error("--app requires a path argument.");
      appPath = next;
    } else if (arg === "--install-dir") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) {
        throw new Error("--install-dir requires a directory argument.");
      }
      installDir = next;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    ...(appPath !== undefined ? { appPath } : {}),
    ...(installDir !== undefined ? { installDir } : {}),
    build,
    sign,
    dryRun,
    json,
    help,
  };
}

const USAGE = `Usage: node scripts/agentville/install-desktop.ts [options]

macOS: ad-hoc sign and install ${DEFAULT_APP_BUNDLE_NAME} into ~/Applications.
Windows: copy the unpacked app to %LOCALAPPDATA%\\Programs and add it to the Start Menu.

Options:
  --app <path>          Path to the built ${DEFAULT_APP_BUNDLE_NAME} (Windows: win-unpacked folder)
  --install-dir <dir>   Where to install (Windows: the app's own folder)
  --build               Run build-desktop-artifact.ts --target dir first
  --no-sign             Skip ad-hoc codesign (macOS)
  --dry-run             Validate and print the execution plan without writing to disk
  --json                Output machine-readable JSON
  -h, --help            Show this help message
`;

if (import.meta.main) {
  try {
    const options = parseInstallDesktopArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(USAGE);
      process.exit(0);
    }
    if (process.platform === "win32") {
      const { source, destination } = installWindowsApp(options);
      const mode = options.dryRun ? "[dry-run] " : "";
      process.stdout.write(
        options.json
          ? `${JSON.stringify({ ok: true, source, destination })}\n`
          : `${mode}Source:      ${source}\n${mode}Destination: ${destination}\n`,
      );
      process.exit(0);
    }
    const result = runDesktopInstall(options);
    if (options.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      const mode = result.dryRun ? "[dry-run] " : "";
      process.stdout.write(`${mode}Source:      ${result.plan.sourceAppPath}\n`);
      process.stdout.write(`${mode}Destination: ${result.plan.destinationAppPath}\n`);
      for (const cmd of result.plan.commands) {
        process.stdout.write(`${mode}Command:     ${cmd.command} ${cmd.args.join(" ")}\n`);
      }
    }
  } catch (error) {
    process.stderr.write(
      `install-desktop: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
