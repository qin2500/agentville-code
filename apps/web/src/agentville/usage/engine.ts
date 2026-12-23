import { createEngineClient, type EngineSchema } from "@t3tools/agentville-client";
import { useEffect, useState } from "react";
import { isElectron } from "../../env";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import {
  isLoopbackHostname,
  resolvePrimaryEnvironmentHttpUrl,
} from "../../environments/primary/target";

const baseUrl = "/api/agentville";
async function request(path: RequestInfo | URL, init?: RequestInit) {
  if (!isElectron) return fetch(path, init);
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(String(path)));
  if (!isLoopbackHostname(url.hostname)) throw new Error("Usage requires a local server");
  const token = await readDesktopPrimaryBearerToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  return fetch(url, { ...init, headers, redirect: "error" });
}
export const engine = createEngineClient({ baseUrl, fetch: request });

export async function updateAccount(
  id: string,
  change: { lowPriority: boolean } | { weeklyReserve: number } | { quarantine: boolean },
) {
  const result = await request(baseUrl + "/accounts/" + encodeURIComponent(id), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!result.ok) throw new Error("Could not update this account (" + result.status + ")");
}

export function useReading<A>(
  path: string,
  schema: EngineSchema<A>,
  interval: number | ((data: A) => number) = 0,
) {
  const [data, setData] = useState<A>();
  const [error, setError] = useState("");
  const [mutation, setMutation] = useState({ saving: false, error: "" });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to the visible engine view and cancel stale reads during writes.
  useEffect(() => {
    if (mutation.saving) return;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    async function refresh() {
      window.clearTimeout(timer);
      controller?.abort();
      if (document.visibilityState === "hidden") return;
      controller = new AbortController();
      const { signal } = controller;
      let delay = typeof interval === "number" ? interval : 5000;
      try {
        const value = await engine.get(path, schema, { signal });
        if (signal.aborted) return;
        setData(value);
        setError("");
        if (typeof interval === "function") delay = interval(value);
      } catch (e) {
        if (signal.aborted) return;
        setError(String(e));
        delay = delay || 15000;
      }
      if (delay) timer = window.setTimeout(refresh, delay);
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [path, schema, interval, mutation]);
  async function save(write: () => Promise<unknown>) {
    setMutation({ saving: true, error: "" });
    try {
      await write();
      setMutation({ saving: false, error: "" });
    } catch (e) {
      setMutation({ saving: false, error: String(e) });
    }
  }
  return { data, error: mutation.error || error, saving: mutation.saving, save };
}
