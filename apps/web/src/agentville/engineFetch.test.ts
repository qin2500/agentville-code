import type { AgentvilleHumanActionRequest } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const load = async (desktop: "browser" | "app" | "older app") => {
  vi.resetModules();
  const fetched: Array<Request> = [];
  const asked: Array<AgentvilleHumanActionRequest> = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    fetched.push(new Request(new URL(String(input), "http://127.0.0.1:3773"), init));
    return new Response("{}", { status: 200 });
  });
  vi.stubGlobal("window", {
    location: { href: "http://127.0.0.1:3773/", origin: "http://127.0.0.1:3773" },
    ...(desktop === "browser"
      ? {}
      : {
          desktopBridge: {
            getLocalEnvironmentBootstraps: () => [
              {
                id: "primary",
                label: "Local environment",
                runningDistro: null,
                httpBaseUrl: "http://127.0.0.1:3773",
                wsBaseUrl: "ws://127.0.0.1:3773",
              },
            ],
            getLocalEnvironmentEnabled: () => true,
            getLocalEnvironmentBearerToken: async () => "bearer",
            ...(desktop === "app"
              ? {
                  agentville: {
                    humanAction: async (request: AgentvilleHumanActionRequest) => {
                      asked.push(request);
                      return {
                        status: 409,
                        contentType: "application/json",
                        body: '{"error":"x"}',
                      };
                    },
                  },
                }
              : {}),
          },
        }),
  });
  const { engineFetch } = await import("./engineFetch");
  return { engineFetch, fetched, asked };
};

const DECIDE = "/api/agentville/gateway/outbox/decide";
const post = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };

describe("engineFetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lets the desktop app's main process send a person's decision", async () => {
    const { engineFetch, fetched, asked } = await load("app");
    const answer = await engineFetch(DECIDE, post);
    expect(asked).toEqual([{ method: "POST", path: "/gateway/outbox/decide", body: "{}" }]);
    expect(fetched).toEqual([]);
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "x" });
  });

  it("sends everything else from the desktop page with its bearer token", async () => {
    const { engineFetch, fetched, asked } = await load("app");
    await engineFetch("/api/agentville/gateway/outbox/hold", post);
    await engineFetch("/api/agentville/accounts/acct-0001", { method: "GET" });
    expect(asked).toEqual([]);
    expect(fetched.map((request) => request.headers.get("authorization"))).toEqual([
      "Bearer bearer",
      "Bearer bearer",
    ]);
  });

  it("does not send a decision that was already cancelled", async () => {
    const { engineFetch, asked } = await load("app");
    await expect(engineFetch(DECIDE, { ...post, signal: AbortSignal.abort() })).rejects.toThrow();
    expect(asked).toEqual([]);
  });

  it("falls back to the bearer token in an app without the call", async () => {
    const { engineFetch, fetched } = await load("older app");
    await engineFetch(DECIDE, post);
    expect(fetched[0]!.headers.get("authorization")).toBe("Bearer bearer");
  });

  it("uses the browser's own session in a browser", async () => {
    const { engineFetch, fetched, asked } = await load("browser");
    await engineFetch(DECIDE, post);
    expect(asked).toEqual([]);
    expect(fetched[0]!.headers.get("authorization")).toBeNull();
  });
});
