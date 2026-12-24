import * as S from "effect/Schema";
import { engineFetch } from "../engineFetch";

export async function request<A>(
  path: string,
  schema: S.Codec<A, unknown, never, unknown>,
  signal?: AbortSignal,
  body?: unknown,
) {
  const response = await engineFetch("/api/agentville/" + path, {
    redirect: "error",
    cache: "no-store",
    ...(signal && { signal }),
    ...(body !== undefined && {
      method: path === "providers/settings" ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) {
    const detail: unknown = await response.json().catch(() => null);
    // Some engine refusals pair a code in `error` with the readable `message`.
    const fields = (detail ?? {}) as { error?: unknown; message?: unknown };
    const text = [fields.message, fields.error].find((value) => typeof value === "string");
    throw new Error(text ?? (response.statusText || String(response.status)));
  }
  return S.decodeUnknownSync(schema)(await response.json());
}
