import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import {
  AGENTVILLE_ENGINE_LOG_ENV,
  AGENTVILLE_ENGINE_URL_ENV,
  AGENTVILLE_HEADLESS_TEST_ENV,
  AGENTVILLE_LAUNCHD_LABEL_ENV,
  DEFAULT_AGENTVILLE_ENGINE_URL,
  DEFAULT_AGENTVILLE_LAUNCHD_LABEL,
  buildLaunchdRestartCommand,
  isHeadlessTestEnv,
  parseAgentvilleEngineBaseUrl,
  parseLaunchdPlistLogPath,
  resolveAgentvilleEngineBaseUrl,
  resolveEngineLogPath,
  resolveLaunchdLabel,
} from "./AgentvilleDesktopConfig.ts";

describe("AgentvilleDesktopConfig", () => {
  it("[parity:I1] validates loopback engine URLs and rejects remote origins", () => {
    assert.strictEqual(
      parseAgentvilleEngineBaseUrl("http://127.0.0.1:5275"),
      "http://127.0.0.1:5275",
    );
    assert.strictEqual(
      parseAgentvilleEngineBaseUrl("http://localhost:5299/"),
      "http://localhost:5299",
    );
    assert.strictEqual(parseAgentvilleEngineBaseUrl("http://[::1]:5275"), "http://[::1]:5275");

    for (const bad of [
      undefined,
      "",
      "https://127.0.0.1:5275",
      "http://example.com:5275",
      "http://192.168.1.5:5275",
      "http://127.0.0.1:5275/api",
      "http://user:pass@127.0.0.1:5275",
      "http://127.0.0.1:5275?x=1",
      "not-a-url",
    ]) {
      assert.strictEqual(parseAgentvilleEngineBaseUrl(bad), undefined, String(bad));
    }

    assert.strictEqual(resolveAgentvilleEngineBaseUrl({}), DEFAULT_AGENTVILLE_ENGINE_URL);
    assert.strictEqual(
      resolveAgentvilleEngineBaseUrl({ [AGENTVILLE_ENGINE_URL_ENV]: "http://example.com:5275" }),
      DEFAULT_AGENTVILLE_ENGINE_URL,
    );
    assert.strictEqual(
      resolveAgentvilleEngineBaseUrl({ [AGENTVILLE_ENGINE_URL_ENV]: "http://127.0.0.1:5290" }),
      "http://127.0.0.1:5290",
    );
  });

  it("[parity:I1] builds launchctl kickstart -k command for macOS attach-only restarts", () => {
    assert.strictEqual(resolveLaunchdLabel({}), DEFAULT_AGENTVILLE_LAUNCHD_LABEL);
    assert.strictEqual(
      resolveLaunchdLabel({ [AGENTVILLE_LAUNCHD_LABEL_ENV]: "local.custom.engine" }),
      "local.custom.engine",
    );
    assert.strictEqual(
      resolveLaunchdLabel({ [AGENTVILLE_LAUNCHD_LABEL_ENV]: "bad label; rm -rf /" }),
      DEFAULT_AGENTVILLE_LAUNCHD_LABEL,
    );

    assert.deepStrictEqual(
      buildLaunchdRestartCommand({
        platform: "darwin",
        label: DEFAULT_AGENTVILLE_LAUNCHD_LABEL,
        uid: 501,
      }),
      {
        command: "launchctl",
        args: ["kickstart", "-k", "gui/501/local.agentville.server"],
      },
    );
    assert.strictEqual(
      buildLaunchdRestartCommand({
        platform: "linux",
        label: DEFAULT_AGENTVILLE_LAUNCHD_LABEL,
        uid: 501,
      }),
      null,
    );
    assert.strictEqual(
      buildLaunchdRestartCommand({
        platform: "darwin",
        label: DEFAULT_AGENTVILLE_LAUNCHD_LABEL,
        uid: undefined,
      }),
      null,
    );
    assert.strictEqual(
      buildLaunchdRestartCommand({
        platform: "darwin",
        label: "../escape",
        uid: 501,
      }),
      null,
    );
  });

  it.effect(
    "[parity:I4] resolves engine log path from env, launchd plist, legacy log, or fallback",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
  <dict>
    <key>StandardOutPath</key>
    <string>/tmp/agentville-out.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/agentville-err.log</string>
  </dict>
</plist>`;
        assert.strictEqual(parseLaunchdPlistLogPath(plist), "/tmp/agentville-err.log");

        const baseInput = {
          path,
          platform: "darwin" as const,
          homeDirectory: "/fake-home",
          fallbackLogDir: "/fake-home/.agentville-code/logs",
        };

        assert.strictEqual(
          resolveEngineLogPath({
            ...baseInput,
            env: { [AGENTVILLE_ENGINE_LOG_ENV]: "~/custom/engine.log" },
            plistXml: plist,
          }),
          "/fake-home/custom/engine.log",
        );
        assert.strictEqual(
          resolveEngineLogPath({
            ...baseInput,
            env: {},
            plistXml: plist,
          }),
          "/tmp/agentville-err.log",
        );
        assert.strictEqual(
          resolveEngineLogPath({
            ...baseInput,
            env: {},
            legacyLogExists: true,
          }),
          "/fake-home/Library/Application Support/Agentville/server.log",
        );
        assert.strictEqual(
          resolveEngineLogPath({
            ...baseInput,
            env: {},
            legacyLogExists: false,
          }),
          "/fake-home/.agentville-code/logs/agentville-engine.log",
        );
        assert.strictEqual(isHeadlessTestEnv({ [AGENTVILLE_HEADLESS_TEST_ENV]: "1" }), true);
        assert.strictEqual(isHeadlessTestEnv({}), false);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
