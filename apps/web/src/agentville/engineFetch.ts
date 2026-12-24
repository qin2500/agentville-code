/**
 * A fetch for the server's `/api/agentville` routes. In a browser the page's own cookie signs it.
 * The desktop page is on another origin and signs with its bearer token, which the server refuses
 * for a decision only a person may make, so the app's main process sends those.
 */
import {
  AGENTVILLE_API_PREFIX,
  isAgentvilleHumanAction,
} from "@t3tools/shared/agentvilleHumanActions";

import { isElectron } from "../env";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import {
  isLoopbackHostname,
  resolvePrimaryEnvironmentHttpUrl,
} from "../environments/primary/target";

const EMPTY_STATUSES = new Set([204, 205, 304]);

const pathOf = (address: string) => address.split("?", 1)[0]!;

async function sendHumanAction(
  method: string,
  path: string,
  init: RequestInit | undefined,
): Promise<Response | null> {
  const bridge = window.desktopBridge?.agentville;
  if (!bridge || !path.startsWith(AGENTVILLE_API_PREFIX)) return null;
  const enginePath = path.slice(AGENTVILLE_API_PREFIX.length);
  // The main process refuses one with a query. Better that than an ordinary request from here.
  if (!isAgentvilleHumanAction(method, pathOf(enginePath))) return null;
  init?.signal?.throwIfAborted();
  const answer = await bridge.humanAction({
    method: method as "POST" | "PUT" | "PATCH" | "DELETE",
    path: enginePath,
    ...(typeof init?.body === "string" ? { body: init.body } : {}),
  });
  init?.signal?.throwIfAborted();
  return new Response(EMPTY_STATUSES.has(answer.status) ? null : answer.body, {
    status: answer.status,
    ...(answer.contentType ? { headers: { "content-type": answer.contentType } } : {}),
  });
}

/** `path` starts at the server's root, such as `/api/agentville/agents`, and may have a query. */
export async function engineFetch(path: string, init?: RequestInit): Promise<Response> {
  if (!isElectron) return fetch(path, init);
  // The resolver takes a path only: it would escape the "?" of a query.
  const pathname = pathOf(path);
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(pathname) + path.slice(pathname.length));
  if (!isLoopbackHostname(url.hostname)) throw new Error("Agentville requires a local server");
  const human = await sendHumanAction(init?.method ?? "GET", path, init);
  if (human) return human;
  const token = await readDesktopPrimaryBearerToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(url, { ...init, headers, redirect: "error" });
}
