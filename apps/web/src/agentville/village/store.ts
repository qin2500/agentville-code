import { importPlan } from "./plan";
import { agentsStore, createAgentsStore, createEngineClient } from "@t3tools/agentville-client";
import { isElectron } from "../../env";
import { engineFetch } from "../engineFetch";

export const villageFetch: typeof fetch = (path, init) =>
  engineFetch(String(path), { ...init, redirect: "error" });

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
