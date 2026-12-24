import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_TELEMETRY_TIER } from "@t3tools/contracts";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  AGENTVILLE_CODE_CLI_NAME,
  AGENTVILLE_CODE_DEFAULT_PORT,
  AGENTVILLE_CODE_DESKTOP_APP_ID,
  AGENTVILLE_CODE_DESKTOP_DEV_APP_ID,
  AGENTVILLE_CODE_DEV_URL_SCHEME,
  AGENTVILLE_CODE_DEV_USER_DATA_DIR_NAME,
  AGENTVILLE_CODE_HOME_DIR_NAME,
  AGENTVILLE_CODE_LAUNCHD_SERVICE_LABEL,
  AGENTVILLE_CODE_MANAGED_PREFERENCES_PATH,
  AGENTVILLE_CODE_PRODUCT_NAME,
  AGENTVILLE_CODE_URL_SCHEME,
  AGENTVILLE_CODE_USER_DATA_DIR_NAME,
  ignoredUpstreamHomeNotice,
} from "./agentvilleCodeIdentity.ts";
import { codexAuthHandoffUrl } from "./codexAuthHandoff.ts";
import { DEFAULT_HOSTED_APP_URL } from "./connectAuth.ts";
import { resolveWorktreeT3Home } from "./devHome.ts";
import { MACOS_MANAGED_PREFERENCES_PATH, managedPolicyPath } from "./managedPolicyFile.ts";
import { isRelayTracingEnabled, resolveTelemetryStatus } from "./otelEnvironment.ts";
import { buildNewThreadLink, promptLinkAppPath, promptLinkDeepLink } from "./promptLinks.ts";
import { providerAuthReturnUrl } from "./providerAuthReturnUrl.ts";
import { buildPairingAppLink } from "./remote.ts";
import { hostedThreadLink } from "./threadLinks.ts";

describe("agentvilleCodeIdentity isolation", () => {
  it("defines distinct fork identity constants that never collide with upstream T3 Code", () => {
    assert.equal(AGENTVILLE_CODE_PRODUCT_NAME, "Agentville Code");
    assert.equal(AGENTVILLE_CODE_HOME_DIR_NAME, ".agentville-code");
    assert.equal(AGENTVILLE_CODE_DESKTOP_APP_ID, "dev.agentville.code");
    assert.equal(AGENTVILLE_CODE_DESKTOP_DEV_APP_ID, "dev.agentville.code.dev");
    assert.equal(AGENTVILLE_CODE_URL_SCHEME, "agentville-code");
    assert.equal(AGENTVILLE_CODE_DEV_URL_SCHEME, "agentville-code-dev");
    assert.equal(AGENTVILLE_CODE_CLI_NAME, "avcode");
    // T3 Code prefers 3773.
    assert.equal(AGENTVILLE_CODE_DEFAULT_PORT, 4773);
    assert.notInclude(AGENTVILLE_CODE_HOME_DIR_NAME, ".t3");
    assert.notInclude(AGENTVILLE_CODE_DESKTOP_APP_ID, "com.t3tools");
    assert.notInclude(AGENTVILLE_CODE_LAUNCHD_SERVICE_LABEL, "com.t3tools");
    assert.notInclude(AGENTVILLE_CODE_USER_DATA_DIR_NAME, "t3code");
    assert.notInclude(AGENTVILLE_CODE_DEV_USER_DATA_DIR_NAME, "t3code");
    assert.notInclude(AGENTVILLE_CODE_MANAGED_PREFERENCES_PATH, "com.t3tools");
  });

  it("names its own variable when only T3 Code's is set", () => {
    const notice = ignoredUpstreamHomeNotice({ T3CODE_HOME: "/srv/t3" });
    assert.include(notice ?? "", "ignores it. Set AGENTVILLE_CODE_HOME");
    assert.isUndefined(ignoredUpstreamHomeNotice({}));
    assert.isUndefined(ignoredUpstreamHomeNotice({ T3CODE_HOME: " " }));
    assert.isUndefined(
      ignoredUpstreamHomeNotice({ T3CODE_HOME: "/srv/t3", AGENTVILLE_CODE_HOME: "/srv/avcode" }),
    );
  });

  it("never defaults any URL or return origin to *.t3.codes", () => {
    assert.equal(DEFAULT_HOSTED_APP_URL, "");
    assert.notMatch(DEFAULT_HOSTED_APP_URL, /t3\.codes/i);

    const newThreadLink = buildNewThreadLink({ prompt: "Check isolation" });
    assert.isTrue(newThreadLink.startsWith("agentville-code://new?"));
    assert.notMatch(newThreadLink, /t3\.codes/i);

    const threadLink = hostedThreadLink({
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
    });
    assert.equal(threadLink, "agentville-code://threads/env-1/thread-1");
    assert.notMatch(threadLink, /t3\.codes/i);

    const deepLink = promptLinkDeepLink("/env-1/thread-1");
    assert.equal(deepLink, "agentville-code://threads/env-1/thread-1");

    const pairingLink = buildPairingAppLink("http://127.0.0.1:5733/pair#token=abc");
    assert.isTrue(pairingLink.startsWith("agentville-code://pair?"));

    const codexHandoff = codexAuthHandoffUrl({
      authorizationUrl:
        "https://auth.openai.com/api/accounts/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=1234567890abcdef&response_type=code&code_challenge_method=S256&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&client_id=oaiapp_test",
      returnUrl: "agentville-code://app/welcome",
      environmentId: EnvironmentId.make("env-1"),
      instanceId: "codex-default" as never,
      flowId: "flow-1",
    });
    assert.isTrue(codexHandoff.startsWith("agentville-code://auth/codex?"));

    assert.isNull(promptLinkAppPath("https://app.t3.codes/new?prompt=hi"));
    assert.isUndefined(providerAuthReturnUrl("https://app.t3.codes/welcome"));
    assert.equal(
      providerAuthReturnUrl("agentville-code://app/welcome"),
      "agentville-code://app/welcome",
    );
  });

  it("turns product telemetry and relay tracing off by default", () => {
    assert.equal(DEFAULT_TELEMETRY_TIER, "off");
    assert.equal(resolveTelemetryStatus({ env: {} }).effectiveTier, "off");
    assert.isFalse(isRelayTracingEnabled({}));
  });

  it("isolates managed policy paths from upstream T3 Code", () => {
    assert.notInclude(MACOS_MANAGED_PREFERENCES_PATH, "com.t3tools");
    for (const platform of ["darwin", "linux", "win32"] as const) {
      assert.notMatch(managedPolicyPath(platform), /t3code/i);
    }
  });

  it.effect("resolves linked worktree home under .agentville-code and never under .t3", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "avcode-devhome-" });
      const worktreeDir = path.join(root, "wt");
      yield* fs.makeDirectory(worktreeDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(worktreeDir, ".git"),
        `gitdir: ${path.join(root, "repo", ".git", "worktrees", "wt")}\n`,
      );

      const resolved = yield* resolveWorktreeT3Home(worktreeDir);
      assert.equal(resolved, path.join(worktreeDir, ".agentville-code"));
      assert.notInclude(resolved ?? "", `${path.sep}.t3`);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
