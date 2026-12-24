import { importPlan } from "./plan";
import { createAgentsStore, createEngineClient } from "@t3tools/agentville-client";
import { EngineStatus } from "@t3tools/agentville-contracts";
import { engineFetch } from "../engineFetch";

export const villageFetch: typeof fetch = (path, init) =>
  engineFetch(String(path), { ...init, redirect: "error" });

export const villageClient = createEngineClient({
  baseUrl: "/api/agentville",
  fetch: villageFetch,
});
export const villageStore = createAgentsStore({
  client: villageClient,
  // Our server never names our own engine there, however busy that is.
  takenByAnother: async (signal) =>
    (await villageClient.get("_status", EngineStatus, { signal })).portHolder !== undefined,
});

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
