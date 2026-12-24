import { EngineRequestError, type Agent } from "@t3tools/agentville-client";
import { isSchemaError } from "effect/Schema";
import { msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import { engineFetch, ServerUnreachableError } from "../engineFetch";

export type Offer = { id: string; at?: { x: number; y: number }; edit?: boolean };
export function openAgentMenu(id: string, at: { x: number; y: number }) {
  window.dispatchEvent(new CustomEvent<Offer>("agentville:menu", { detail: { id, at } }));
}
export function openAgentSheet(id: string, edit = false) {
  window.dispatchEvent(new CustomEvent<Offer>("agentville:menu", { detail: { id, edit } }));
}

/** Why a request failed, in the engine's own words when it gave any: those are written for people. */
export function failureReason(error: unknown, m: MessageResolver): string {
  if (error instanceof ServerUnreachableError)
    return m(msg("The Agentville server isn't reachable."));
  if (error instanceof EngineRequestError) {
    const { body, status } = error;
    if (typeof body === "object" && body !== null && "error" in body) return String(body.error);
    return m(msg`The engine refused with status ${{ status }}.`);
  }
  // Not JSON, or not what was asked for.
  if (error instanceof SyntaxError || isSchemaError(error))
    return m(msg("The engine's answer couldn't be read."));
  return error instanceof Error ? error.message : String(error);
}

export async function patchAgent(
  id: string,
  changes: {
    [K in keyof NonNullable<Agent["overrides"]>]?: NonNullable<Agent["overrides"]>[K] | null;
  },
) {
  const path = "/api/agentville/overrides/" + encodeURIComponent(id);
  const response = await engineFetch(path, {
    method: "PATCH",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  if (!response.ok)
    throw new EngineRequestError(path, response.status, await response.json().catch(() => null));
}
