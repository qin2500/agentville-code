import { createEngineClient } from "@t3tools/agentville-client";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { HelperStatusSchema } from "./helper.tsx";

const decodeHelperStatus = Schema.decodeSync(HelperStatusSchema);

describe("HelperSettingsSection contract", () => {
  it("[parity:J2] decodes default-off Haiku helper status and toggles via /api/agentville/helper", async () => {
    const seen: Array<{ readonly url: string; readonly method: string; readonly body?: string }> =
      [];
    let enabled = false;

    const client = createEngineClient({
      baseUrl: "/api/agentville",
      fetch: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? init.body : undefined;
        seen.push({ url, method, ...(body !== undefined ? { body } : {}) });
        if (method === "POST" && body) {
          enabled = (JSON.parse(body) as { readonly enabled: boolean }).enabled;
        }
        return new Response(
          JSON.stringify({
            enabled,
            callsToday: enabled ? 3 : 0,
            lastError: null,
            lastOkAt: enabled ? 1_700_000_000_000 : null,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const initial = await client.get("/helper", HelperStatusSchema);
    expect(initial).toEqual({
      enabled: false,
      callsToday: 0,
      lastError: null,
      lastOkAt: null,
    });

    const toggled = await client.post("/helper", { enabled: true }, HelperStatusSchema);
    expect(toggled.enabled).toBe(true);
    expect(toggled.callsToday).toBe(3);
    expect(decodeHelperStatus(toggled)).toEqual(toggled);
    expect(seen).toEqual([
      { url: "/api/agentville/helper", method: "GET" },
      { url: "/api/agentville/helper", method: "POST", body: JSON.stringify({ enabled: true }) },
    ]);
  });
});
