import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

import { createEngineClient, EngineRequestError } from "./client.ts";

const Ok = Schema.Struct({ ok: Schema.Boolean });

const fakeFetch = (body: unknown = { ok: true }, status = 200) =>
  vi.fn<typeof globalThis.fetch>(async () => Response.json(body, { status }));

const sent = (fetch: ReturnType<typeof fakeFetch>) => {
  const [url, init] = fetch.mock.calls[0]!;
  return { url, init: init!, headers: new Headers(init!.headers) };
};

describe("createEngineClient", () => {
  it("joins the base URL and path, and never marks a get", async () => {
    const fetch = fakeFetch();
    const client = createEngineClient({ baseUrl: "/api/agentville/", fetch });
    await expect(client.get("/agents", Ok)).resolves.toEqual({ ok: true });
    expect(sent(fetch).url).toBe("/api/agentville/agents");
    expect(sent(fetch).init.method).toBe("GET");
    expect(sent(fetch).headers.has("X-Agentville-UI")).toBe(false);
  });

  it("marks a post only when the caller passes operate", async () => {
    for (const operate of [undefined, false, true]) {
      const fetch = fakeFetch();
      const client = createEngineClient({ baseUrl: "http://127.0.0.1:1/api", fetch });
      await client.post("notify/clear", { id: "a" }, Ok, operate === undefined ? {} : { operate });
      const { init, headers } = sent(fetch);
      expect(init.method).toBe("POST");
      expect(init.body).toBe('{"id":"a"}');
      expect(headers.get("Content-Type")).toBe("application/json");
      expect(headers.get("X-Agentville-UI")).toBe(operate ? "1" : null);
    }
  });

  it("uses the global fetch when none is given", async () => {
    const fetch = fakeFetch();
    vi.stubGlobal("fetch", fetch);
    try {
      await createEngineClient({ baseUrl: "/api/agentville" }).get("agents", Ok);
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports the status and the engine's message", async () => {
    const client = createEngineClient({
      baseUrl: "/x",
      fetch: fakeFetch({ error: "Local requests only" }, 403),
    });
    const error = await client.get("agents", Ok).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(EngineRequestError);
    expect(error).toMatchObject({
      status: 403,
      message: expect.stringContaining("Local requests"),
    });
  });

  it("rejects an answer that doesn't match the schema", async () => {
    const client = createEngineClient({ baseUrl: "/x", fetch: fakeFetch({ ok: "no" }) });
    await expect(client.get("agents", Ok)).rejects.toThrow();
  });
});
