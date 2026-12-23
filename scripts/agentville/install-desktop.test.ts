// oxlint-disable effecttsgo/node-builtin-import -- Tests create temporary fake .app bundles without touching ~/Applications.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import {
  DEFAULT_APP_BUNDLE_NAME,
  findBuiltMacApp,
  parseInstallDesktopArgs,
  planDesktopInstall,
  runDesktopInstall,
  type PlannedCommand,
} from "./install-desktop.ts";

function makeTempDir(prefix: string): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
}

function createFakeMacApp(
  rootDir: string,
  options: { readonly withDefaultAppAsar?: boolean } = {},
) {
  const appPath = NodePath.join(rootDir, DEFAULT_APP_BUNDLE_NAME);
  const contentsDir = NodePath.join(appPath, "Contents");
  const resourcesDir = NodePath.join(contentsDir, "Resources");
  NodeFS.mkdirSync(resourcesDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(contentsDir, "Info.plist"),
    '<?xml version="1.0"?><plist version="1.0"><dict></dict></plist>',
  );
  if (options.withDefaultAppAsar) {
    NodeFS.writeFileSync(NodePath.join(resourcesDir, "default_app.asar"), "dummy");
  }
  return appPath;
}

describe("install-desktop", () => {
  it("[parity:I8] parses CLI flags and validates missing arguments", () => {
    assert.deepStrictEqual(
      parseInstallDesktopArgs([
        "--app",
        "/tmp/Agentville Code.app",
        "--install-dir",
        "/tmp/Apps",
        "--build",
        "--no-sign",
        "--dry-run",
        "--json",
      ]),
      {
        appPath: "/tmp/Agentville Code.app",
        installDir: "/tmp/Apps",
        build: true,
        sign: false,
        dryRun: true,
        json: true,
        help: false,
      },
    );
    assert.throws(() => parseInstallDesktopArgs(["--app"]), /--app requires/);
    assert.throws(() => parseInstallDesktopArgs(["--install-dir"]), /--install-dir requires/);
    assert.throws(() => parseInstallDesktopArgs(["--bogus"]), /Unknown option/);
  });

  it("[parity:I8] dry-run produces ad-hoc codesign and ditto plan with zero side effects", () => {
    const tmp = makeTempDir("av-install-dry-");
    try {
      const fakeHome = NodePath.join(tmp, "home");
      const releaseDir = NodePath.join(tmp, "repo", "release", "mac-arm64");
      const appPath = createFakeMacApp(releaseDir, { withDefaultAppAsar: true });

      assert.strictEqual(findBuiltMacApp(NodePath.join(tmp, "repo", "release")), appPath);

      const invoked: PlannedCommand[] = [];
      const result = runDesktopInstall(
        {
          dryRun: true,
          searchDirs: [NodePath.join(tmp, "repo", "release")],
        },
        {
          platform: "darwin",
          homeDir: fakeHome,
          repoRoot: NodePath.join(tmp, "repo"),
          runCommand: (command, args) => {
            invoked.push({ command, args });
            return { ok: true, status: 0, stdout: "", stderr: "" };
          },
        },
      );

      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.dryRun, true);
      assert.strictEqual(invoked.length, 0);
      assert.strictEqual(result.executed.length, 0);
      assert.strictEqual(
        result.plan.destinationAppPath,
        NodePath.join(fakeHome, "Applications", DEFAULT_APP_BUNDLE_NAME),
      );
      assert.deepStrictEqual(result.plan.commands, [
        {
          command: "codesign",
          args: ["--force", "--deep", "--sign", "-", appPath],
        },
        {
          command: "ditto",
          args: [appPath, NodePath.join(fakeHome, "Applications", DEFAULT_APP_BUNDLE_NAME)],
        },
        {
          command: "codesign",
          args: ["--verify", "--deep", "--strict", result.plan.destinationAppPath],
        },
      ]);
      // Dry-run never mutates files or creates ~/Applications.
      assert.strictEqual(NodeFS.existsSync(result.plan.defaultAppAsarPath), true);
      assert.strictEqual(NodeFS.existsSync(NodePath.join(fakeHome, "Applications")), false);
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("[parity:I8] executes default_app.asar cleanup, ad-hoc codesign, and ditto in order against temp dir", () => {
    const tmp = makeTempDir("av-install-exec-");
    try {
      const fakeHome = NodePath.join(tmp, "home");
      const installDir = NodePath.join(fakeHome, "Applications");
      const appPath = createFakeMacApp(NodePath.join(tmp, "build"), {
        withDefaultAppAsar: true,
      });

      const recorded: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }> =
        [];
      const result = runDesktopInstall(
        {
          appPath,
          installDir,
          dryRun: false,
        },
        {
          platform: "darwin",
          homeDir: fakeHome,
          runCommand: (command, args) => {
            recorded.push({ command, args });
            // Verify default_app.asar is removed before codesign runs.
            if (command === "codesign") {
              assert.strictEqual(
                NodeFS.existsSync(
                  NodePath.join(appPath, "Contents", "Resources", "default_app.asar"),
                ),
                false,
              );
            }
            return { ok: true, status: 0, stdout: "", stderr: "" };
          },
        },
      );

      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.removedDefaultAppAsar, true);
      assert.deepStrictEqual(
        recorded.map((entry) => entry.command),
        ["codesign", "ditto", "codesign"],
      );
      assert.deepStrictEqual(recorded[0]?.args, ["--force", "--deep", "--sign", "-", appPath]);
      assert.deepStrictEqual(recorded[1]?.args, [
        appPath,
        NodePath.join(installDir, DEFAULT_APP_BUNDLE_NAME),
      ]);
      assert.deepStrictEqual(recorded[2]?.args, [
        "--verify",
        "--deep",
        "--strict",
        NodePath.join(installDir, DEFAULT_APP_BUNDLE_NAME),
      ]);
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("[parity:I8] refuses non-macOS hosts and invalid bundle directories", () => {
    const tmp = makeTempDir("av-install-invalid-");
    try {
      assert.throws(
        () =>
          planDesktopInstall({ dryRun: true, build: true }, { platform: "linux", homeDir: tmp }),
        /unsupported platform/,
      );
      const notAnApp = NodePath.join(tmp, "not-an-app");
      NodeFS.mkdirSync(notAnApp);
      assert.throws(
        () =>
          planDesktopInstall(
            { appPath: notAnApp, dryRun: true },
            { platform: "darwin", homeDir: tmp },
          ),
        /Expected a macOS \.app bundle/,
      );
      const incompleteApp = NodePath.join(tmp, DEFAULT_APP_BUNDLE_NAME);
      NodeFS.mkdirSync(incompleteApp);
      assert.throws(
        () =>
          planDesktopInstall(
            { appPath: incompleteApp, dryRun: true },
            { platform: "darwin", homeDir: tmp },
          ),
        /missing Contents\/Info\.plist/,
      );
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("[parity:I8] [parity:I10] builds on a fresh checkout and records the checkout in the bundle", () => {
    const tmp = makeTempDir("av-install-build-");
    try {
      const repoRoot = NodePath.join(tmp, "repo");
      const built = NodePath.join(repoRoot, "release", "mac-arm64");
      const installDir = NodePath.join(tmp, "Applications");
      const result = runDesktopInstall(
        { build: true, installDir },
        {
          platform: "darwin",
          arch: "arm64",
          repoRoot,
          homeDir: tmp,
          runCommand: (command, _args, options) => {
            if (command === "cargo") return { ok: false, status: null, stdout: "", stderr: "" };
            if (command === "node") {
              // A Mac without Rust still gets the app, without the optional resource monitor.
              assert.strictEqual(options?.env?.T3CODE_DESKTOP_SKIP_RESOURCE_MONITOR, "true");
              createFakeMacApp(built);
            }
            return { ok: true, status: 0, stdout: "", stderr: "" };
          },
        },
      );
      assert.deepStrictEqual(
        result.executed.map((step) => step.command),
        ["node", "codesign", "ditto", "codesign"],
      );
      assert.strictEqual(
        NodeFS.readFileSync(
          NodePath.join(built, DEFAULT_APP_BUNDLE_NAME, "Contents/Resources/agentville-repo-path"),
          "utf8",
        ),
        `${repoRoot}\n`,
      );
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
