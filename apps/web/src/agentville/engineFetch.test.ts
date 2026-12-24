// oxlint-disable effecttsgo/node-builtin-import -- one test scans the source tree.
import type { AgentvilleHumanActionRequest } from "@t3tools/contracts";
import { AGENTVILLE_PAGE_HEADERS } from "@t3tools/shared/agentvilleHumanActions";
import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// Compiled here, before any test's time limit starts: the first import is slow on a busy machine.
import "./accounts/api";
import "./engineFetch";
import "./panel/api";
import "./terminal/transport";
import "./usage/engine";

const load = async (desktop: "browser" | "app" | "older app") => {
  vi.resetModules();
  // The desktop page is not on the server's origin, so a relative address never reaches it.
  const page = desktop === "browser" ? "http://127.0.0.1:3773/" : "agentville-code://app/";
  const addresses: Array<string> = [];
  const fetched: Array<Request> = [];
  const asked: Array<AgentvilleHumanActionRequest> = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input), page);
    addresses.push(url.href);
    fetched.push(new Request(url, init));
    return new Response("{}", { status: 200 });
  });
  vi.stubGlobal("window", {
    location: { href: page, origin: page.replace(/\/$/, "") },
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
            getRelayTelemetryEnabled: () => false,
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
  return { engineFetch, addresses, fetched, asked };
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

  it("has no caller whose headers the server would refuse from the desktop page", () => {
    // Read from the source, as a new header would break one call, and only in the desktop app.
    // A header this can't name, such as a computed one, counts as one the server refuses.
    const pages = import.meta.dirname;
    const files = [pages, NodePath.join(pages, "../../../../packages/agentville-client/src")]
      .flatMap((folder) =>
        NodeFS.readdirSync(folder, { encoding: "utf8", recursive: true }).map((name) =>
          NodePath.join(folder, name),
        ),
      )
      .filter((file) => /\.tsx?$/.test(file) && !/\.(test|fixture)\.|[\\/]testing[\\/]/.test(file));
    const given = files.flatMap((file) =>
      Array.from(
        NodeFS.readFileSync(file, "utf8").matchAll(
          /\bheaders: *(?:\{([^}]*)\}|([^{\s][^,}]*))|\bheaders\.(?:set|append)\(([^,]*)/g,
        ),
        ([, literal, value, name]) => literal?.split(",") ?? [value ?? name ?? ""],
      )
        .flat()
        .map((entry) => entry.split(":")[0]!.replace(/["\s]/g, "").toLowerCase())
        .filter(Boolean)
        .map((name) => ({ name, file })),
    );
    expect(given.map(({ name }) => name)).toEqual(
      expect.arrayContaining([...AGENTVILLE_PAGE_HEADERS]),
    );
    expect(
      given.filter(
        ({ name }) => !(AGENTVILLE_PAGE_HEADERS as ReadonlyArray<string>).includes(name),
      ),
    ).toEqual([]);
  });

  it.each(["app", "browser"] as const)(
    "sends every query from the %s exactly as its caller wrote it",
    async (where) => {
      const { addresses } = await load(where);
      const { searchConversations } = await import("./panel/api");
      const { engine } = await import("./usage/engine");
      const { createHttpTerminalTransport, pageEngineHttp } = await import("./terminal/transport");
      await searchConversations("a+b & c?");
      await engine.get("spend?minutes=60", Schema.Unknown);
      const { httpBase, fetch } = pageEngineHttp();
      await createHttpTerminalTransport({ httpBase, fetch, wsBase: "" }).jobState("a/1", 5);
      expect(addresses).toEqual([
        "http://127.0.0.1:3773/api/agentville/search?q=a%2Bb%20%26%20c%3F",
        "http://127.0.0.1:3773/api/agentville/spend?minutes=60",
        "http://127.0.0.1:3773/api/agentville/term/a%2F1/job?since=5",
      ]);
    },
  );

  it.each(["app", "browser"] as const)("reaches the accounts from the %s", async (where) => {
    const { addresses, asked } = await load(where);
    const { accountsApi } = await import("./accounts/api");
    await accountsApi.getUsage(true);
    await accountsApi.patchAccount("acct-1", { label: "Work" });
    const server = "http://127.0.0.1:3773/api/agentville/accounts";
    const usage = server + "/usage?fresh=1";
    expect(addresses).toEqual(where === "app" ? [usage] : [usage, server + "/acct-1"]);
    expect(asked.map(({ method, path }) => method + path)).toEqual(
      where === "app" ? ["PATCH/accounts/acct-1"] : [],
    );
  });

  it("never sends a person's decision as an ordinary request because of a query", async () => {
    const { engineFetch, fetched, asked } = await load("app");
    await engineFetch(DECIDE + "?x", post);
    await engineFetch("/api/agentville/accounts/acct-1?a=/term/a1", { method: "DELETE" });
    expect(asked.map(({ method, path }) => method + path)).toEqual([
      "POST/gateway/outbox/decide?x",
      "DELETE/accounts/acct-1?a=/term/a1",
    ]);
    expect(fetched).toEqual([]);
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
