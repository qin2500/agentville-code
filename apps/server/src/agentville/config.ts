/**
 * Where the Agentville engine listens. Agentville Code only attaches to an engine that launchd
 * already runs; it never starts one.
 */
import * as Config from "effect/Config";

export const AGENTVILLE_ENGINE_URL_ENV = "AGENTVILLE_ENGINE_URL";
export const DEFAULT_AGENTVILLE_ENGINE_URL = "http://127.0.0.1:5275";

/** Local copies of the user's artifacts: pages that agents wrote. */
export const ARTIFACT_VIEW_PREFIX = "/artifact-view";

/** Marks every request this server sends the engine, so the engine can audit them later. */
export const AGENTVILLE_VIA_HEADER = "x-agentville-via";
export const AGENTVILLE_VIA = "agentville-code";

/** The engine's own local-request guard accepts exactly these host names. */
const ENGINE_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The engine's origin (`http://127.0.0.1:5275`), or undefined when `raw` is not a plain
 * loopback HTTP origin. Anything else would send proxied requests off this machine, or to a
 * host name the engine refuses as non-local.
 */
export function parseEngineBaseUrl(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:") return undefined;
  if (!ENGINE_LOOPBACK_HOSTS.has(url.hostname)) return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return undefined;
  return url.origin;
}

/** The raw setting; `AgentvilleEngine` validates it and falls back to the default. */
export const engineUrlSetting = Config.String(AGENTVILLE_ENGINE_URL_ENV).pipe(
  Config.withDefault(DEFAULT_AGENTVILLE_ENGINE_URL),
);
