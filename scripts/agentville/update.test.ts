// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise real temporary git checkouts and a local loopback HTTP mock GitHub API.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_MIN_RATE_LIMIT_MS,
  createForkUpdater,
  isUpstreamT3Repo,
  parseGitHubRepo,
  parseUpdateCliArgs,
} from "./update.ts";

function git(cwd: string, args: ReadonlyArray<string>): string {
  const result = NodeChildProcess.spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
  return (result.stdout ?? "").trim();
}

function makeTempForkCheckout(remoteUrl: string, branch = "agentville") {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-update-test-"));
  const bare = NodePath.join(root, "origin.git");
  const clone = NodePath.join(root, "checkout");
  git(root, ["init", "--bare", bare]);
  git(root, ["clone", bare, clone]);
  git(clone, ["checkout", "-b", branch]);
  NodeFS.writeFileSync(NodePath.join(clone, "README.md"), "v1\n");
  git(clone, ["add", "README.md"]);
  git(clone, ["commit", "-m", "Initial fork commit"]);
  git(clone, ["push", "-u", "origin", branch]);
  const initialSha = git(clone, ["rev-parse", "HEAD"]);
  git(clone, ["remote", "set-url", "origin", remoteUrl]);
  return { root, bare, clone, initialSha };
}

async function startMockGitHubApi(
  handler: (req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse) => void,
) {
  const requests: string[] = [];
  const server = NodeHttp.createServer((req, res) => {
    requests.push(req.url ?? "");
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected TCP address");
  return {
    apiUrl: `http://127.0.0.1:${String(address.port)}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("fork updater (scripts/agentville/update.ts)", () => {
  it("[parity:I10] parses GitHub URLs and rejects upstream pingdotgg/t3code", () => {
    assert.strictEqual(
      parseGitHubRepo("https://github.com/example-fork/agentville-code.git"),
      "example-fork/agentville-code",
    );
    assert.strictEqual(
      parseGitHubRepo("git@github.com:example-fork/agentville-code.git"),
      "example-fork/agentville-code",
    );
    assert.strictEqual(parseGitHubRepo("https://gitlab.com/a/b.git"), null);

    assert.strictEqual(isUpstreamT3Repo("pingdotgg/t3code"), true);
    assert.strictEqual(isUpstreamT3Repo("PINGDOTGG/T3CODE"), true);
    assert.strictEqual(isUpstreamT3Repo("example-fork/agentville-code"), false);

    assert.deepStrictEqual(parseUpdateCliArgs(["apply", "--dry-run", "--json"]), {
      subcommand: "apply",
      dryRun: true,
      json: true,
      help: false,
    });
  });

  it("[parity:I10] refuses upstream pingdotgg/t3code even via origin or env override", async () => {
    const repo = makeTempForkCheckout("https://github.com/pingdotgg/t3code.git");
    const mockApi = await startMockGitHubApi((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "identical", ahead_by: 0, commits: [] }));
    });
    try {
      const updater = createForkUpdater({
        root: repo.clone,
        env: { AGENTVILLE_CODE_UPDATE_API: mockApi.apiUrl },
      });
      const status = await updater.check();
      assert.strictEqual(status.enabled, false);
      assert.include(status.why ?? "", "pingdotgg/t3code");
      assert.strictEqual(mockApi.requests.length, 0);

      // Even on a fork origin, setting AGENTVILLE_CODE_UPDATE_REPO=pingdotgg/t3code is refused.
      git(repo.clone, [
        "remote",
        "set-url",
        "origin",
        "https://github.com/example-fork/agentville-code.git",
      ]);
      const overridden = createForkUpdater({
        root: repo.clone,
        env: {
          AGENTVILLE_CODE_UPDATE_API: mockApi.apiUrl,
          AGENTVILLE_CODE_UPDATE_REPO: "pingdotgg/t3code",
        },
      });
      const overrideStatus = await overridden.check();
      assert.strictEqual(overrideStatus.enabled, false);
      assert.include(overrideStatus.why ?? "", "pingdotgg/t3code");
      assert.strictEqual(mockApi.requests.length, 0);
    } finally {
      await mockApi.close();
      NodeFS.rmSync(repo.root, { recursive: true, force: true });
    }
  });

  it("[parity:I10] checks fork origin on 6h cadence, respects rate limits, and supports dry-run apply", async () => {
    const repo = makeTempForkCheckout("https://github.com/example-fork/agentville-code.git");
    let nowMs = 1_700_000_000_000;
    let mode: "ahead" | "ratelimit" = "ahead";
    const remoteHeadSha = "abcdef1234567890abcdef1234567890abcdef12";

    const mockApi = await startMockGitHubApi((_req, res) => {
      if (mode === "ratelimit") {
        res.writeHead(429, { "retry-after": "1800" });
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ahead",
          ahead_by: 2,
          commits: [
            {
              sha: "1111111222222233333334444444555555566666",
              commit: {
                message: "feat: first change\n\ndetails",
                committer: { date: "2026-12-22T00:00:00Z" },
              },
            },
            {
              sha: remoteHeadSha,
              commit: {
                message: "fix: latest fork fix",
                committer: { date: "2026-12-22T01:00:00Z" },
              },
            },
          ],
        }),
      );
    });

    try {
      const updater = createForkUpdater({
        root: repo.clone,
        now: () => nowMs,
        env: { AGENTVILLE_CODE_UPDATE_API: mockApi.apiUrl },
      });

      const status = await updater.check();
      assert.strictEqual(status.enabled, true);
      assert.strictEqual(status.repo, "example-fork/agentville-code");
      assert.strictEqual(status.targetBranch, "agentville");
      assert.strictEqual(status.behindBy, 2);
      assert.strictEqual(status.canApply, true);
      assert.strictEqual(status.checkIntervalMs, UPDATE_CHECK_INTERVAL_MS);
      assert.strictEqual(status.latest?.sha, remoteHeadSha);
      assert.strictEqual(status.changes[0]?.title, "fix: latest fork fix");
      assert.strictEqual(
        mockApi.requests[0],
        `/repos/example-fork/agentville-code/compare/${repo.initialSha}...agentville`,
      );

      // Dry-run apply reports planned steps without modifying git HEAD.
      const dryApply = await updater.apply({ dryRun: true });
      assert.strictEqual(dryApply.ok, true);
      assert.strictEqual(dryApply.dryRun, true);
      assert.strictEqual(
        dryApply.steps.every((step) => step.skipped === true),
        true,
      );
      assert.strictEqual(git(repo.clone, ["rev-parse", "HEAD"]), repo.initialSha);

      // Dirty worktree blocks apply.
      NodeFS.writeFileSync(NodePath.join(repo.clone, "README.md"), "dirty edit\n");
      const dirtyApply = await updater.apply({ dryRun: true });
      assert.strictEqual(dirtyApply.ok, false);
      assert.include(dirtyApply.error ?? "", "uncommitted");
      NodeFS.writeFileSync(NodePath.join(repo.clone, "README.md"), "v1\n");

      // Rate-limit response backs off for at least 15 minutes (or Retry-After).
      mode = "ratelimit";
      nowMs += 61_000;
      await updater.start();
      const limited = await updater.check();
      updater.stop();
      assert.include(limited.error ?? "", "rate-limited");
      assert.ok((limited.nextCheckAt ?? 0) >= nowMs + UPDATE_MIN_RATE_LIMIT_MS);
    } finally {
      await mockApi.close();
      NodeFS.rmSync(repo.root, { recursive: true, force: true });
    }
  });
});
