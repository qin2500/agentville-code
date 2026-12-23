import { createEngineClient } from "@t3tools/agentville-client";
import { isElectron } from "../../env";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import {
  isLoopbackHostname,
  resolvePrimaryEnvironmentHttpUrl,
} from "../../environments/primary/target";

function localUrl(path: string) {
  const url = new URL(isElectron ? resolvePrimaryEnvironmentHttpUrl(path) : path, location.origin);
  if (!isLoopbackHostname(url.hostname)) throw new Error("Expected local server");
  return url;
}

export async function localFetch(path: string, init?: RequestInit) {
  const url = localUrl(path);
  const headers = new Headers(init?.headers);
  const token = isElectron && (await readDesktopPrimaryBearerToken());
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(url, { ...init, headers, redirect: "error" });
}

export const client = createEngineClient({
  baseUrl: "/api/agentville",
  fetch: (path, init) => localFetch(String(path), init),
});

export async function relayUrl(browser: string, target: string) {
  const url = localUrl("/api/agentville/browsers/live");
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams({ browser, target }).toString();
  if (isElectron) {
    const response = await localFetch("/api/auth/websocket-ticket/media", { method: "POST" });
    if (!response.ok) throw new Error("Media authentication failed");
    const { ticket } = await response.json();
    if (typeof ticket !== "string") throw new Error("Missing media ticket");
    url.searchParams.set("wsTicket", ticket);
  }
  return url;
}
