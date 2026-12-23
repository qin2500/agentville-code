import { assert, describe, it } from "@effect/vitest";

import {
  DEFAULT_IDLE_RELOAD_MS,
  DEFAULT_TERMINAL_COOLDOWN_MS,
  createIdleReloadController,
  extractPageBuildId,
} from "./idleReload.ts";

describe("idleReload", () => {
  it("[parity:I11] extracts hashed Vite entry script build ids", () => {
    assert.strictEqual(
      extractPageBuildId('<script type="module" src="/assets/index-AbC123_z.js"></script>'),
      "index-AbC123_z.js",
    );
    assert.strictEqual(extractPageBuildId("<html><body>dev</body></html>"), null);
  });

  it("[parity:I11] reloads automatically only when idle >= 20s with no drafts, dialog, or terminal", () => {
    let clock = 100_000;
    let snapshot = {
      lastUserActivityAt: 95_000,
      typing: false,
      hasDrafts: false,
      hasOpenDialog: false,
      hasOpenTerminal: false,
    };
    const reloaded: string[] = [];
    const deferred: string[] = [];

    const controller = createIdleReloadController({
      initialBuildId: "index-old111.js",
      now: () => clock,
      getSnapshot: () => snapshot,
      onReload: (build) => reloaded.push(build),
      onTerminalDeferred: (build) => deferred.push(build),
    });

    // Unchanged build does nothing.
    assert.strictEqual(controller.observeBuild("index-old111.js"), "unchanged");

    // Newer build while user was active 5s ago waits.
    assert.strictEqual(controller.observeBuild("index-new222.js"), "waiting-busy");
    assert.strictEqual(controller.pendingBuildId(), "index-new222.js");
    assert.strictEqual(reloaded.length, 0);

    // Idle >= 20s, but typing or draft or open dialog still blocks reload.
    clock = 95_000 + DEFAULT_IDLE_RELOAD_MS;
    snapshot = { ...snapshot, typing: true };
    assert.strictEqual(controller.evaluate(), "waiting-busy");

    snapshot = { ...snapshot, typing: false, hasDrafts: true };
    assert.strictEqual(controller.evaluate(), "waiting-busy");

    snapshot = { ...snapshot, hasDrafts: false, hasOpenDialog: true };
    assert.strictEqual(controller.evaluate(), "waiting-busy");

    // Clear blockers -> reloads cleanly.
    snapshot = { ...snapshot, hasOpenDialog: false };
    assert.strictEqual(controller.evaluate(), "reloaded");
    assert.deepStrictEqual(reloaded, ["index-new222.js"]);
    assert.strictEqual(controller.pendingBuildId(), null);
    assert.strictEqual(deferred.length, 0);
  });

  it("[parity:I11] defers reload when a built-in terminal is open with a 10-minute prompt cooldown", () => {
    let clock = 200_000;
    let hasOpenTerminal = true;
    const reloaded: string[] = [];
    const deferred: string[] = [];

    const controller = createIdleReloadController({
      initialBuildId: "index-v1.js",
      now: () => clock,
      getSnapshot: () => ({
        lastUserActivityAt: 0,
        typing: false,
        hasDrafts: false,
        hasOpenDialog: false,
        hasOpenTerminal,
      }),
      onReload: (build) => reloaded.push(build),
      onTerminalDeferred: (build) => deferred.push(build),
    });

    assert.strictEqual(controller.observeBuild("index-v2.js"), "deferred-terminal");
    assert.deepStrictEqual(deferred, ["index-v2.js"]);
    assert.strictEqual(reloaded.length, 0);

    // Within 10 minutes, does not re-prompt.
    clock += DEFAULT_TERMINAL_COOLDOWN_MS - 1;
    assert.strictEqual(controller.evaluate(), "deferred-cooldown");
    assert.strictEqual(deferred.length, 1);

    // After 10 minutes, prompts again.
    clock += 1;
    assert.strictEqual(controller.evaluate(), "deferred-terminal");
    assert.strictEqual(deferred.length, 2);

    // Closing the terminal allows the pending build to reload.
    hasOpenTerminal = false;
    assert.strictEqual(controller.evaluate(), "reloaded");
    assert.deepStrictEqual(reloaded, ["index-v2.js"]);
  });
});
