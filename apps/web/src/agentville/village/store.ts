import { importPlan } from "./plan";
import { createAgentsStore, createEngineClient } from "@t3tools/agentville-client";
import { engineFetch } from "../engineFetch";
import { nameChats } from "./chatNames";

export const villageFetch: typeof fetch = (path, init) =>
  engineFetch(String(path), { ...init, redirect: "error" });

export const villageClient = createEngineClient({
  baseUrl: "/api/agentville",
  fetch: villageFetch,
});
export const villageStore = createAgentsStore({ client: villageClient, complete: nameChats });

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
