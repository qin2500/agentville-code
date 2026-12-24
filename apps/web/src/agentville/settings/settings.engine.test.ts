/**
 * Every setting on the Agentville settings page, saved on a throwaway engine (never port 5275) with
 * the request the page makes: the engine keeps it over a restart, and it changes what the engine
 * does. AgentvilleSettings.browser.test.tsx proves that the page makes those requests.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test beside a non-Effect engine.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { createEngineClient, SpendReport, WorkNetwork } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

import { Providers } from "../providers/model";
import { HelperStatusSchema } from "../registry/settingsSections/helper";
import { startDevEngine, type DevEngine } from "../terminal/testing/devEngine";

const isWindows = NodeOS.type() === "Windows_NT";
/** Stands in for `claude`: records its arguments and writes the job file a real start would. */
const fakeStarts = NodeURL.fileURLToPath(
  new URL(
    "../../../../../packages/agentville-engine/upstream/test/fixtures/bin/claude-bg",
    import.meta.url,
  ),
);
const Enabled = S.Struct({ enabled: S.Boolean });
const GatewayDeadlines = S.Struct({ autoMinutes: S.Number, autoSendSeconds: S.Number });
const GatewayRoutes = S.Struct({
  routes: S.Array(S.Struct({ agentId: S.String, about: S.String })),
});
const Outbox = S.Struct({
  gateway: S.Struct({
    outbox: S.Array(S.Struct({ body: S.String, createdAt: S.Number, autoAt: S.NullOr(S.Number) })),
  }),
});

async function settingsEngine(extra: Record<string, string> = {}) {
  const engine = await startDevEngine(extra);
  const client = createEngineClient({
    baseUrl: `${engine.url}/api`,
    // What the server's proxy adds for the routes that only the page may call.
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        headers: { ...init?.headers, origin: engine.url, "x-agentville-ui": "1" },
      }),
  });
  return {
    engine,
    client,
    async restart() {
      await engine.stop();
      await engine.restart();
    },
    saveProviders: (patch: object) =>
      engine.request("/providers/settings", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-agentville-ui": "1" },
        body: JSON.stringify(patch),
      }),
    [Symbol.asyncDispose]: () => engine.dispose(),
  };
}

/** One agent asking the engine to start another, as the `agentville` command does. */
async function agentStart(engine: DevEngine) {
  const response = await engine.request("/agents/start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ session: engine.ids.boss, prompt: "Say hello" }),
  });
  const { error } = (await response.json()) as { error?: string };
  return { code: response.status, error };
}

describe.skipIf(isWindows)("Agentville settings on the real engine", () => {
  it.each([
    ["[parity:J2] the helper", "helper"],
    ["[parity:F19] pausing agents when every account is out", "usage-pause"],
    ["[parity:F20] telling parents about subagents stopped by limits", "sub-limit"],
    ["[parity:F21] compacting large idle jobs on a switch", "switch-compact"],
  ])("keeps %s", async (_name, path) => {
    await using page = await settingsEngine();
    const before = (await page.client.get(path, Enabled)).enabled;
    const saved = await page.client.post(path, { enabled: !before }, Enabled);
    expect(saved.enabled).toBe(!before);
    await page.restart();
    expect((await page.client.get(path, Enabled)).enabled).toBe(!before);
    await page.client.post(path, { enabled: before }, Enabled);
    expect((await page.client.get(path, Enabled)).enabled).toBe(before);
  });

  it("answers the helper's section with its calls and last error", async () => {
    await using page = await settingsEngine();
    expect(await page.client.get("/helper", HelperStatusSchema)).toEqual({
      enabled: false,
      callsToday: 0,
      lastError: null,
      lastOkAt: null,
    });
  });

  it("[parity:F9] keeps auto-switch off", async () => {
    await using page = await settingsEngine();
    const enabled = async () =>
      (await page.client.get("spend?minutes=60", SpendReport)).autoSwitch.enabled;
    const before = await enabled();
    await page.client.post("autoswitch", { enabled: !before }, S.Unknown);
    expect(await enabled()).toBe(!before);
    await page.restart();
    expect(await enabled()).toBe(!before);
  });

  it("[parity:F15] keeps which network is the work Wi-Fi", async () => {
    await using page = await settingsEngine({ AGENTVILLE_NETWORK_ID: "gw:fixture" });
    const work = async () => (await page.client.get("network", WorkNetwork)).current.work;
    expect(await work()).toBe(false);
    await page.client.post("network/work", { work: true }, WorkNetwork);
    await page.restart();
    expect(await work()).toBe(true);
    await page.client.post("network/work", { work: false }, WorkNetwork);
    expect(await work()).toBe(false);
  });

  it("[parity:G6] keeps the provider settings, and holds agents to the start limits", async () => {
    await using page = await settingsEngine({ AGENTVILLE_CLAUDE_BIN: fakeStarts });
    const { engine } = page;
    const next = {
      defaultProvider: "gemini",
      providerOrder: ["gemini", "claude"],
      handoff: { mode: "ask", minWaitMs: 45 * 60_000 },
    };
    expect((await page.saveProviders(next)).status).toBe(200);
    await page.restart();
    expect(await page.client.get("providers", Providers)).toMatchObject(next);
    await page.saveProviders({ defaultProvider: "claude", providerOrder: ["claude", "gemini"] });

    await page.saveProviders({ agentStarts: { enabled: false } });
    expect(await agentStart(engine)).toMatchObject({
      code: 403,
      error: "agent starts are disabled",
    });
    // Agents call this API too, and must not turn it back on themselves.
    const byAgent = await engine.request("/providers/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentStarts: { enabled: true } }),
    });
    expect(byAgent.status).toBe(403);

    await page.saveProviders({ agentStarts: { enabled: true, perHour: 1, maxDepth: 2 } });
    expect((await page.client.get("providers", Providers)).agentStarts).toEqual({
      enabled: true,
      perHour: 1,
      maxDepth: 2,
    });
    expect(await agentStart(engine)).toMatchObject({ code: 200 });
    expect(await agentStart(engine)).toMatchObject({
      code: 429,
      error: "per-caller hourly start limit reached",
    });
  });

  it("[parity:H1] keeps the gateway's routes and deadlines, and sends by the new deadline", async () => {
    await using page = await settingsEngine();
    const { engine } = page;
    const data = engine.env.AGENTVILLE_DATA_DIR!;
    const home = NodePath.join(data, "gateway-home");
    NodeFS.mkdirSync(home, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(data, "gateway.json"),
      JSON.stringify({ name: "Front desk", home, workdir: home, keepAlive: false }),
    );
    await page.restart();
    /** How long after it was written a message goes out by itself, in ms. */
    const deadline = async (body: string) => {
      const queued = await engine.request("/gateway/outbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: engine.ids.boss, kind: "ask", to: "Robin", body }),
      });
      expect(queued.status).toBe(200);
      // The engine answers with its last scan while the next one runs.
      return vi.waitFor(
        async () => {
          const { gateway } = await page.client.get("agents", Outbox);
          const item = gateway.outbox.find((entry) => entry.body === body);
          if (!item) throw new Error("not listed yet");
          return item.autoAt && item.autoAt - item.createdAt;
        },
        { timeout: 10_000 },
      );
    };

    await page.client.post("gateway/route/settings", { autoSendSeconds: 0 }, GatewayDeadlines);
    expect(await deadline("The build is green.")).toBeNull();
    await page.client.post("gateway/route/settings", { autoSendSeconds: 3600 }, GatewayDeadlines);
    await page.client.post("gateway/route/settings", { autoMinutes: 9 }, GatewayDeadlines);
    const route = {
      agentId: `claude-code:${engine.ids.boss}`,
      agentName: "Boss",
      about: "billing",
    };
    await page.client.post("gateway/routes", { routes: [route] }, GatewayRoutes);

    await page.restart();
    expect(await page.client.get("gateway/status", GatewayDeadlines)).toMatchObject({
      autoMinutes: 9,
      autoSendSeconds: 3600,
    });
    expect((await page.client.get("gateway/routes", GatewayRoutes)).routes).toMatchObject([
      { agentId: route.agentId, about: "billing" },
    ]);
    expect(await deadline("The release is out.")).toBe(3600_000);
    await page.client.post("gateway/routes", { routes: [] }, GatewayRoutes);
    expect((await page.client.get("gateway/routes", GatewayRoutes)).routes).toEqual([]);
  });
});
