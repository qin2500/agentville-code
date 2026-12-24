/**
 * The engine routes only the person at the page may use, as the desktop app sees them. The server's
 * `ENGINE_ROUTES` decides; `AgentvilleProxy.test.ts` fails when this list differs from it.
 */
export const AGENTVILLE_API_PREFIX = "/api/agentville";

/** Carries the desktop app's per-launch secret from its main process to its own server only. */
export const AGENTVILLE_HUMAN_HEADER = "x-agentville-human";

/** All the desktop page may send with an engine request: it is on another origin than the server. */
export const AGENTVILLE_PAGE_HEADERS = ["authorization", "content-type"] as const;

export const AGENTVILLE_HUMAN_ACTIONS: ReadonlyArray<{
  readonly method: string;
  /** The engine path after `/api`, with `:name` for one path segment. */
  readonly path: string;
}> = [
  { method: "PUT", path: "/providers/settings" },
  { method: "POST", path: "/accounts/add/start" },
  { method: "PATCH", path: "/accounts/:id" },
  { method: "DELETE", path: "/accounts/:id" },
  { method: "POST", path: "/accounts/free-reset" },
  { method: "POST", path: "/accounts/free-reset-web" },
  { method: "POST", path: "/gateway/route/settings" },
  { method: "POST", path: "/gateway/route/decide" },
  { method: "POST", path: "/gateway/outbox/decide" },
  { method: "POST", path: "/gateway/outbox/pause" },
  { method: "POST", path: "/pick-folder" },
  { method: "POST", path: "/observer" },
];

const patterns = AGENTVILLE_HUMAN_ACTIONS.map(({ method, path }) => ({
  method,
  pattern: new RegExp(`^${path.replace(/:[a-z]+/g, "[^/]+")}$`),
}));

/**
 * Whether `method` on `path` (after `/api/agentville`) is one of them. The path must be exactly what
 * a URL parser makes of it, so no query, dot segment or backslash can turn it into another route.
 */
export function isAgentvilleHumanAction(method: string, path: string): boolean {
  if (!patterns.some((entry) => entry.method === method && entry.pattern.test(path))) return false;
  const full = `${AGENTVILLE_API_PREFIX}${path}`;
  return URL.parse(full, "http://localhost")?.pathname === full;
}
