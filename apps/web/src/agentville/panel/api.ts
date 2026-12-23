import { isElectron } from "../../env";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import {
  isLoopbackHostname,
  resolvePrimaryEnvironmentHttpUrl,
} from "../../environments/primary/target";

export interface ConversationSearchHit {
  readonly id: string;
  readonly name: string;
  readonly matched: string;
  readonly project: string;
  readonly at: number;
}

export interface ConversationSearchResult {
  readonly q: string;
  readonly results: ReadonlyArray<ConversationSearchHit>;
}

export type OverridePatchResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly kind: "unreachable" | "http" | "unknown";
      readonly status?: number;
      readonly detail?: string;
    };

async function engineFetch(path: string, init?: RequestInit): Promise<Response> {
  const fullPath = `/api/agentville/${path.replace(/^\/+/, "")}`;
  if (!isElectron) {
    return window.fetch(fullPath, init);
  }
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(fullPath));
  if (!isLoopbackHostname(url.hostname)) {
    throw new Error("Village requires a local server");
  }
  const token = await readDesktopPrimaryBearerToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return window.fetch(url, { ...init, headers, redirect: "error" });
}

export async function searchConversations(
  query: string,
  signal?: AbortSignal,
): Promise<ConversationSearchResult | null> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return null;
  try {
    const res = await engineFetch(`search?q=${encodeURIComponent(q)}`, {
      cache: "no-store",
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { results?: unknown };
    const results = Array.isArray(body.results)
      ? (body.results as ReadonlyArray<ConversationSearchHit>)
      : [];
    return { q, results };
  } catch {
    return null;
  }
}

export async function patchAgentOverride(
  id: string,
  body: Record<string, unknown>,
): Promise<OverridePatchResult> {
  try {
    const res = await engineFetch(`overrides/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: unknown };
      return {
        ok: false,
        kind: "http",
        status: res.status,
        ...(typeof payload.error === "string" ? { detail: payload.error } : {}),
      };
    }
    return { ok: true };
  } catch (err) {
    if (err instanceof TypeError) return { ok: false, kind: "unreachable" };
    return {
      ok: false,
      kind: "unknown",
      ...(err instanceof Error ? { detail: err.message } : {}),
    };
  }
}

export async function clearAgentNotice(id: string): Promise<boolean> {
  try {
    const res = await engineFetch("notify/clear", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
