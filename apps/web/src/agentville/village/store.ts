import { importPlan } from "./plan";
import { agentsStore, createAgentsStore, createEngineClient } from "@t3tools/agentville-client";
import { isElectron } from "../../env";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import {
  isLoopbackHostname,
  resolvePrimaryEnvironmentHttpUrl,
} from "../../environments/primary/target";

// Desktop serves its shell on a separate origin from the local server.
export const villageFetch: typeof fetch = async (path, init) => {
  if (!isElectron) return fetch(path, { ...init, redirect: "error" });
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(String(path)));
  if (!isLoopbackHostname(url.hostname)) throw new Error("Village requires a local server");
  const token = await readDesktopPrimaryBearerToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(url, { ...init, headers, redirect: "error" });
};

export const villageClient = createEngineClient({
  baseUrl: "/api/agentville",
  fetch: villageFetch,
});
export const villageStore = isElectron ? createAgentsStore({ client: villageClient }) : agentsStore;

export async function loadPlan(signal: AbortSignal) {
  try {
    const response = await villageFetch("/api/agentville/world-plan", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(800)]),
    });
    if (response.ok) {
      const plan: unknown = await response.json();
      if (!signal.aborted) importPlan(plan, localStorage);
    }
  } catch {
    // Offline, sync disabled or storage blocked. The renderer can use the local plan.
  }
}
