import { EngineRequestError, type Agent } from "@t3tools/agentville-client";
import { villageFetch } from "../village/store";

export type Offer = { id: string; at?: { x: number; y: number }; edit?: boolean };
export function openAgentMenu(id: string, at: { x: number; y: number }) {
  window.dispatchEvent(new CustomEvent<Offer>("agentville:menu", { detail: { id, at } }));
}
export function openAgentSheet(id: string, edit = false) {
  window.dispatchEvent(new CustomEvent<Offer>("agentville:menu", { detail: { id, edit } }));
}

export function readAgentHash() {
  if (!location.hash.startsWith("#agent=")) return null;
  try {
    return decodeURIComponent(location.hash.slice(7)) || null;
  } catch {
    return null;
  }
}

export function selectAgent(id: string | null) {
  const hash = id ? "#agent=" + encodeURIComponent(id) : "";
  history.replaceState(history.state, "", location.pathname + location.search + hash);
}

export async function patchAgent(
  id: string,
  changes: {
    [K in keyof NonNullable<Agent["overrides"]>]?: NonNullable<Agent["overrides"]>[K] | null;
  },
) {
  const path = "/api/agentville/overrides/" + encodeURIComponent(id);
  const response = await villageFetch(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  if (!response.ok)
    throw new EngineRequestError(path, response.status, await response.json().catch(() => null));
}
