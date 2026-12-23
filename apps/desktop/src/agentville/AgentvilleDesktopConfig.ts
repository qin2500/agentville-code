/**
 * Pure configuration and helpers for Agentville Code's desktop shell integration.
 *
 * Attach-only: launchd (`local.agentville.server`) is the engine's only supervisor. The desktop
 * shell never spawns or kills the engine directly; "Restart Engine" asks launchd to kickstart it.
 */
import type * as Path from "effect/Path";

export const AGENTVILLE_ENGINE_URL_ENV = "AGENTVILLE_ENGINE_URL";
export const DEFAULT_AGENTVILLE_ENGINE_URL = "http://127.0.0.1:5275";

export const AGENTVILLE_LAUNCHD_LABEL_ENV = "AGENTVILLE_LAUNCHD_LABEL";
export const DEFAULT_AGENTVILLE_LAUNCHD_LABEL = "local.agentville.server";

export const AGENTVILLE_ENGINE_LOG_ENV = "AGENTVILLE_ENGINE_LOG";
export const AGENTVILLE_HEADLESS_TEST_ENV = "AGENTVILLE_HEADLESS_TEST";

export const AGENTVILLE_VIA_HEADER = "x-agentville-via";
export const AGENTVILLE_VIA = "agentville-code-desktop";

const ENGINE_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const LAUNCHD_LABEL_PATTERN = /^[A-Za-z0-9._-]+$/;

type PathLike = Pick<Path.Path, "join" | "resolve">;

/**
 * Validates that an engine URL is a plain loopback HTTP origin (`http://127.0.0.1:5275`,
 * `http://localhost:5275`, or `http://[::1]:5275`). Returns `undefined` for any other URL so the
 * desktop shell never probes a remote host.
 */
export function parseAgentvilleEngineBaseUrl(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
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

export function resolveAgentvilleEngineBaseUrl(
  env: Readonly<Record<string, string | undefined>>,
): string {
  return (
    parseAgentvilleEngineBaseUrl(env[AGENTVILLE_ENGINE_URL_ENV]) ?? DEFAULT_AGENTVILLE_ENGINE_URL
  );
}

export function resolveLaunchdLabel(env: Readonly<Record<string, string | undefined>>): string {
  const candidate = env[AGENTVILLE_LAUNCHD_LABEL_ENV]?.trim();
  if (candidate !== undefined && LAUNCHD_LABEL_PATTERN.test(candidate)) {
    return candidate;
  }
  return DEFAULT_AGENTVILLE_LAUNCHD_LABEL;
}

export function isHeadlessTestEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[AGENTVILLE_HEADLESS_TEST_ENV] === "1";
}

export interface LaunchdRestartCommand {
  readonly command: "launchctl";
  readonly args: readonly ["kickstart", "-k", string];
}

/**
 * Builds the `launchctl kickstart -k` command for restarting the launchd-supervised engine on
 * macOS. Returns `null` on non-macOS platforms or when a numeric user id is unavailable.
 */
export function buildLaunchdRestartCommand(input: {
  readonly platform: NodeJS.Platform;
  readonly label: string;
  readonly uid: number | undefined;
}): LaunchdRestartCommand | null {
  if (input.platform !== "darwin") return null;
  if (input.uid === undefined || !Number.isInteger(input.uid) || input.uid < 0) return null;
  if (!LAUNCHD_LABEL_PATTERN.test(input.label)) return null;
  return {
    command: "launchctl",
    args: ["kickstart", "-k", `gui/${String(input.uid)}/${input.label}`],
  };
}

function unescapeXmlEntities(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function readPlistStringKey(plistXml: string, key: string): string | undefined {
  const pattern = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`);
  const match = pattern.exec(plistXml);
  const raw = match?.[1]?.trim();
  return raw ? unescapeXmlEntities(raw) : undefined;
}

/**
 * Extracts the log path from a launchd plist XML file, preferring `StandardErrorPath` then
 * `StandardOutPath`.
 */
export function parseLaunchdPlistLogPath(plistXml: string): string | undefined {
  return (
    readPlistStringKey(plistXml, "StandardErrorPath") ??
    readPlistStringKey(plistXml, "StandardOutPath")
  );
}

export function launchdPlistPath(
  path: Pick<Path.Path, "join">,
  homeDirectory: string,
  label: string,
): string {
  return path.join(homeDirectory, "Library", "LaunchAgents", `${label}.plist`);
}

function expandTildePath(
  path: Pick<Path.Path, "join">,
  rawPath: string,
  homeDirectory: string,
): string {
  if (rawPath === "~") return homeDirectory;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return path.join(homeDirectory, rawPath.slice(2));
  }
  return rawPath;
}

export interface ResolveEngineLogPathInput {
  readonly path: PathLike;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly homeDirectory: string;
  readonly fallbackLogDir: string;
  readonly plistXml?: string | undefined;
  readonly legacyLogExists?: boolean;
}

/** Resolves the engine log path: env override, launchd plist log, legacy macOS log, or fallback. */
export function resolveEngineLogPath(input: ResolveEngineLogPathInput): string {
  const fromEnv = input.env[AGENTVILLE_ENGINE_LOG_ENV]?.trim();
  if (fromEnv) {
    return input.path.resolve(expandTildePath(input.path, fromEnv, input.homeDirectory));
  }

  if (input.platform === "darwin" && input.plistXml !== undefined) {
    const fromPlist = parseLaunchdPlistLogPath(input.plistXml);
    if (fromPlist) {
      return input.path.resolve(expandTildePath(input.path, fromPlist, input.homeDirectory));
    }
  }

  if (input.platform === "darwin" && input.legacyLogExists === true) {
    return input.path.join(
      input.homeDirectory,
      "Library",
      "Application Support",
      "Agentville",
      "server.log",
    );
  }

  return input.path.join(input.fallbackLogDir, "agentville-engine.log");
}
