// oxlint-disable effecttsgo/node-builtin-import -- Scans the repository with git and runs the installer.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  AGENTVILLE_CODE_NO_RELEASES_MESSAGE,
  AGENTVILLE_CODE_RELEASE_REPO,
  AGENTVILLE_CODE_REPORT_REPO,
  AGENTVILLE_CODE_UPSTREAM_REPO,
} from "./agentvilleCodeIdentity.ts";
import {
  cliReleaseAssetUrl,
  cliReleaseDownloadBaseUrl,
  cliReleaseIndexPageUrl,
  cliReleasesAvailable,
  cliReleasesPageUrl,
} from "./cliRelease.ts";

const root = NodePath.resolve(import.meta.dirname, "../../..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(root, file), "utf8");

/** Files that may name upstream, none of them to download a release. */
const MAY_NAME_UPSTREAM = [
  "packages/shared/src/agentvilleCodeIdentity.ts",
  // Source and docs links.
  "apps/marketing/src/lib/site.ts",
  "apps/web/src/components/settings/MultipleAccountsNote.tsx",
  "apps/web/src/components/workflows/WorkflowInbox.tsx",
  "packages/contracts/src/environmentHttp.ts",
  // Upstream's triage playbook, which only a build with a report repository hands to an agent.
  "apps/server/src/triage/triagePrompt.ts",
  // The provider model list, data read from the upstream source tree.
  "apps/server/src/provider/ModelManifest.ts",
];

describe("upstream releases", () => {
  it("has no release repository to download from", () => {
    expect(AGENTVILLE_CODE_RELEASE_REPO).toBeNull();
    expect(cliReleasesAvailable()).toBe(false);
    expect(cliReleasesAvailable("https://mirror.example/releases")).toBe(false);
    for (const build of [
      () => cliReleasesPageUrl(),
      () => cliReleaseIndexPageUrl(1),
      () => cliReleaseDownloadBaseUrl("1.2.3"),
      () => cliReleaseDownloadBaseUrl("1.2.3", "https://mirror.example/releases"),
      () => cliReleaseAssetUrl("1.2.3", "SHA256SUMS"),
    ]) {
      expect(build).toThrow(AGENTVILLE_CODE_NO_RELEASES_MESSAGE);
    }
  });

  it("is named by no source that could download one", () => {
    const named = NodeChildProcess.execFileSync(
      "git",
      [
        "grep",
        "--untracked",
        "-lIi",
        AGENTVILLE_CODE_UPSTREAM_REPO,
        "--",
        "apps/*/src/*",
        "packages/*/src/*",
        "scripts/npm-launcher",
        "scripts/build-npm-launcher.ts",
        ":!*.test.ts",
        ":!*.test.tsx",
        ":!*.md",
      ],
      { cwd: root, encoding: "utf8" },
    )
      .split("\n")
      .filter((file) => file !== "");
    expect(named.filter((file) => !MAY_NAME_UPSTREAM.includes(file))).toEqual([]);
  });

  // Reports and stars act on someone else's public project with the person's own account.
  it("gets no issue, star or report from a build of ours", () => {
    expect(AGENTVILLE_CODE_REPORT_REPO).toBeNull();
    const naming = MAY_NAME_UPSTREAM.filter((file) =>
      new RegExp(`${AGENTVILLE_CODE_UPSTREAM_REPO}/(issues|stargazers|discussions)`, "i").test(
        read(file),
      ),
    );
    expect(naming).toEqual(["apps/server/src/triage/triagePrompt.ts"]);
  });

  // T3 Code's site, installers and phone app are not ours to send people to.
  it("is not what the app links to", () => {
    const linking = NodeChildProcess.execFileSync(
      "git",
      [
        "grep",
        "--untracked",
        "-lIE",
        "https://([a-z.]*t3\\.codes|apps\\.apple\\.com|play\\.google\\.com)|npmjs\\.org/t3/",
        "--",
        "apps/web/src",
        "apps/desktop/src",
        "apps/server/src",
        "packages/*/src/*",
        ":!packages/agentville-engine",
        ":!*.test.ts",
        ":!*.test.tsx",
      ],
      { cwd: root, encoding: "utf8" },
    );
    expect(linking.trim().split("\n").toSorted()).toEqual([
      // The custom frontend window's guide and terms, which DECISIONS.md lists as unsettled.
      "apps/desktop/src/window/DesktopFrontendPages.ts",
      // Asked only once we publish releases.
      "apps/server/src/cloud/npmRelease.ts",
      // The schema's name in a t3.json, a file both apps read.
      "packages/contracts/src/t3ProjectFile.ts",
    ]);
  });

  it.each(["setAgentvilleCodeReleaseRepoForTesting", "setAgentvilleCodeReportRepoForTesting"])(
    "lets only tests call %s",
    (setter) => {
      const callers = NodeChildProcess.execFileSync(
        "git",
        [
          "grep",
          "--untracked",
          "-l",
          setter,
          "--",
          "apps",
          "packages",
          "scripts",
          ":!*.test.ts",
          ":!*.test.tsx",
        ],
        { cwd: root, encoding: "utf8" },
      );
      expect(callers.trim()).toBe("packages/shared/src/agentvilleCodeIdentity.ts");
    },
  );

  it.each(["scripts/install.sh", "scripts/install.ps1"])("%s exits before installing", (script) => {
    const source = read(script);
    const guard = source.slice(source.indexOf("# agentville-guard-begin"));
    expect(guard).toContain(AGENTVILLE_CODE_NO_RELEASES_MESSAGE);
    expect(guard.indexOf("exit 1")).toBeLessThan(guard.indexOf("# agentville-guard-end"));
    expect(source.indexOf("# agentville-guard-end")).toBeLessThan(
      source.indexOf(AGENTVILLE_CODE_UPSTREAM_REPO),
    );
  });

  it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "install.sh fails with the message",
    () => {
      const result = NodeChildProcess.spawnSync("sh", [NodePath.join(root, "scripts/install.sh")], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: "/nonexistent" },
      });
      expect(result.status).toBe(1);
      expect(result.stderr.trim()).toBe(AGENTVILLE_CODE_NO_RELEASES_MESSAGE);
    },
  );
});
