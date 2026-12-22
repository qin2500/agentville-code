import * as S from "effect/Schema";
import { isElectron } from "../../env";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import {
  isLoopbackHostname,
  resolvePrimaryEnvironmentHttpUrl,
} from "../../environments/primary/target";

export async function request<A>(
  path: string,
  schema: S.Codec<A, unknown, never, unknown>,
  signal?: AbortSignal,
  body?: unknown,
) {
  const relative = "/api/agentville/" + path;
  const url = isElectron ? new URL(resolvePrimaryEnvironmentHttpUrl(relative)) : relative;
  const headers = new Headers();
  if (typeof url !== "string") {
    if (!isLoopbackHostname(url.hostname)) throw new Error("Village requires a local server");
    const token = await readDesktopPrimaryBearerToken();
    if (token) headers.set("Authorization", "Bearer " + token);
  }
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(url, {
    headers,
    redirect: "error",
    cache: "no-store",
    ...(signal && { signal }),
    ...(body !== undefined && {
      method: path === "providers/settings" ? "PUT" : "POST",
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) {
    const detail: unknown = await response.json().catch(() => null);
    throw new Error(
      detail && typeof detail === "object" && "error" in detail && typeof detail.error === "string"
        ? detail.error
        : response.statusText || String(response.status),
    );
  }
  return S.decodeUnknownSync(schema)(await response.json());
}
