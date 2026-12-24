export const AGENTVILLE_CODE_PRODUCT_NAME = "Agentville Code";
export const AGENTVILLE_CODE_HOME_DIR_NAME = ".agentville-code";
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

/**
 * The GitHub `owner/name` whose releases this fork may install. `null` until the fork publishes its
 * own, and every release download fails closed. Upstream's releases are never a fallback.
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
export const AGENTVILLE_CODE_NO_REPORTS_MESSAGE =
  "Agentville Code has no place for problem reports yet, so it doesn't send or file any.";
export const AGENTVILLE_CODE_UPSTREAM_REPO = "pingdotgg/t3code";
export const AGENTVILLE_CODE_NO_RELEASES_MESSAGE =
  "Agentville Code updates from its git checkout (see docs/agentville/DEV.md). It does not download releases.";
