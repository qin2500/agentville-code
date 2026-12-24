export const AGENTVILLE_CODE_PRODUCT_NAME = "Agentville Code";
export const AGENTVILLE_CODE_HOME_DIR_NAME = ".agentville-code";
/** Moves this app's data folder. `T3CODE_HOME` moves upstream's, so nothing here may read that. */
export const AGENTVILLE_CODE_HOME_ENV = "AGENTVILLE_CODE_HOME";
export const AGENTVILLE_CODE_DESKTOP_APP_ID = "dev.agentville.code";
export const AGENTVILLE_CODE_DESKTOP_DEV_APP_ID = "dev.agentville.code.dev";
export const AGENTVILLE_CODE_URL_SCHEME = "agentville-code";
export const AGENTVILLE_CODE_DEV_URL_SCHEME = "agentville-code-dev";
export const AGENTVILLE_CODE_URL_SCHEME_PREFIX = `${AGENTVILLE_CODE_URL_SCHEME}://`;
export const AGENTVILLE_CODE_DEV_URL_SCHEME_PREFIX = `${AGENTVILLE_CODE_DEV_URL_SCHEME}://`;
export const AGENTVILLE_CODE_CLI_NAME = "avcode";
export const AGENTVILLE_CODE_CLI_WINDOWS_NAME = `${AGENTVILLE_CODE_CLI_NAME}.cmd`;
export const AGENTVILLE_CODE_CLI_EXE_NAME = `${AGENTVILLE_CODE_CLI_NAME}.exe`;
export const AGENTVILLE_CODE_USER_DATA_DIR_NAME = "agentville-code";
export const AGENTVILLE_CODE_DEV_USER_DATA_DIR_NAME = "agentville-code-dev";
export const AGENTVILLE_CODE_LINUX_DESKTOP_ENTRY = `${AGENTVILLE_CODE_DESKTOP_APP_ID}.desktop`;
export const AGENTVILLE_CODE_LINUX_DEV_DESKTOP_ENTRY = `${AGENTVILLE_CODE_DESKTOP_DEV_APP_ID}.desktop`;
export const AGENTVILLE_CODE_BOOT_SERVICE_NAME = "agentville-code";
export const AGENTVILLE_CODE_LAUNCHD_SERVICE_LABEL = `${AGENTVILLE_CODE_DESKTOP_APP_ID}.service`;
/** T3 Code's own background service, which this fork never manages but must not share data with. */
export const T3_CODE_BOOT_SERVICE_NAME = "t3code";
export const T3_CODE_LAUNCHD_SERVICE_LABEL = "com.t3tools.t3code.service";
export const AGENTVILLE_CODE_MANAGED_PREFERENCES_PATH = `/Library/Managed Preferences/${AGENTVILLE_CODE_DESKTOP_APP_ID}.plist`;
export const AGENTVILLE_CODE_COMPILE_CACHE_DIR_NAME = "agentville-code";
/** Names this app in the record that a running server writes, which T3 Code's servers write too. */
export const AGENTVILLE_CODE_RUNTIME_RECORD_APP = "agentville-code";
/**
 * What the engine gets as the title of a chat nobody has named, since the real one can be the
 * person's first message. The page knows it by this and never shows it.
 */
export const AGENTVILLE_CODE_UNNAMED_CHAT = "Agentville Code thread";
/** T3 Code prefers 3773. With a port of our own, neither app takes the other's place on a machine. */
export const AGENTVILLE_CODE_DEFAULT_PORT = 4773;

/** For the log, once at startup: what someone who set only upstream's variable needs to know. */
export function ignoredUpstreamHomeNotice(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  if (!env.T3CODE_HOME?.trim() || env[AGENTVILLE_CODE_HOME_ENV]?.trim()) return undefined;
  return `T3CODE_HOME is set, but ${AGENTVILLE_CODE_PRODUCT_NAME} ignores it. Set ${AGENTVILLE_CODE_HOME_ENV} to choose where it keeps its data.`;
}

/**
 * The GitHub `owner/name` whose releases this fork may install. `null` until the fork publishes its
 * own, and every release download fails closed. Upstream's releases are never a fallback. Before it
 * names one, `npmRelease.ts` needs another place to ask: the npm package `t3` is upstream's.
 */
export let AGENTVILLE_CODE_RELEASE_REPO: string | null = null;

/** For upstream's download tests only, which need a repository to exist. */
export function setAgentvilleCodeReleaseRepoForTesting(repo: string | null): void {
  AGENTVILLE_CODE_RELEASE_REPO = repo;
}

/**
 * The GitHub `owner/name` that takes problem reports about this app. `null` until the fork has one,
 * and triage, agent feedback, bug report links and the star prompt stay off. Never upstream's.
 */
export let AGENTVILLE_CODE_REPORT_REPO: string | null = null;

/** For upstream's tests of those features only, which need a repository to exist. */
export function setAgentvilleCodeReportRepoForTesting(repo: string | null): void {
  AGENTVILLE_CODE_REPORT_REPO = repo;
}

/**
 * Author and committer of the commits this app makes by itself, such as checkpoints. They stay in
 * the person's repository. The address can't belong to anyone: GitHub links a commit to the account
 * whose address it has, and `<name>@users.noreply.github.com` is that account's.
 */
export const AGENTVILLE_CODE_GIT_IDENTITY = {
  GIT_AUTHOR_NAME: AGENTVILLE_CODE_PRODUCT_NAME,
  GIT_AUTHOR_EMAIL: "noreply@agentville-code.invalid",
  GIT_COMMITTER_NAME: AGENTVILLE_CODE_PRODUCT_NAME,
  GIT_COMMITTER_EMAIL: "noreply@agentville-code.invalid",
} as const;

/**
 * The names providers get for this app. They are still upstream's: a provider may treat a name it
 * doesn't know differently, so each one changes only after the owner decides (DECISIONS.md).
 */
/** Claude Code's `CLAUDE_CODE_ENTRYPOINT`: how the session was launched, in usage telemetry. */
export const CLAUDE_ENTRYPOINT_NAME = "t3-code";
/** Codex's client name and originator. OpenAI fits the model list to it. */
export const CODEX_CLIENT_NAME = "T3 Code";
/** The name OpenAI's consent page suggests when a ChatGPT account first connects. */
export const CHATGPT_AGENT_NAME_HINT = "T3 Code";
/** `clientInfo` for agents that speak ACP, and Muse's protocol of the same shape. */
export const ACP_CLIENT = { name: "t3-code", title: "T3 Code" } as const;

export const AGENTVILLE_CODE_NO_REPORTS_MESSAGE =
  "Agentville Code has no place for problem reports yet, so it doesn't send or file any.";
export const AGENTVILLE_CODE_UPSTREAM_REPO = "pingdotgg/t3code";

/** Our copy of the guides, for the links in the app. `t3ConnectTroubleshootingUrl` names it too. */
export const AGENTVILLE_CODE_USER_GUIDES_URL =
  "https://github.com/qin2500/agentville-code/blob/HEAD/docs/user";
export const AGENTVILLE_CODE_NO_RELEASES_MESSAGE =
  "Agentville Code updates from its git checkout (see docs/agentville/DEV.md). It does not download releases.";
/** The service runs a published release, so nothing offers it while `AGENTVILLE_CODE_RELEASE_REPO` is null. */
export const AGENTVILLE_CODE_NO_SERVICE_MESSAGE =
  "The background service runs a published release, and Agentville Code has none yet. Keep `avcode serve` open in a terminal instead, or `avcode serve --lan` for your other devices.";
