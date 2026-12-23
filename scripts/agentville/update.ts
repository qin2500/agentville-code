#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Standalone fork updater CLI runs directly under Node.
// oxlint-disable effecttsgo/global-fetch -- Standalone updater CLI queries GitHub compare API directly with injectable fetch.
// oxlint-disable effecttsgo/global-timers -- Standalone non-Effect updater schedules 6-hour checks with setTimeout.
/** Fork update checker and ff-only updater against origin only; refuses upstream pingdotgg/t3code (parity I10). */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { AGENTVILLE_CODE_UPSTREAM_REPO } from "@t3tools/shared/agentvilleCodeIdentity";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");
const DEFAULT_GITHUB_API = "https://api.github.com";
const DEFAULT_FORK_BRANCH = "agentville";
export const UPDATE_CHECK_INTERVAL_MS = 6 * 3600_000;
const UPDATE_FIRST_CHECK_DELAY_MS = 15_000;
const UPDATE_OFFLINE_RETRY_MS = 30 * 60_000;
const UPDATE_MIN_FRESH_MS = 60_000;
export const UPDATE_MIN_RATE_LIMIT_MS = 15 * 60_000;

const USER_AGENT = "agentville-code-update-check";
const MAX_CHANGES = 10;
const MAX_TITLE = 120;
const VALID_REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const VALID_BRANCH_RE = /^[A-Za-z0-9._/-]+$/;

function isTestEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  return (
    env.AGENTVILLE_TEST === "1" ||
    env.NODE_ENV === "test" ||
    env.VITEST === "true" ||
    Boolean(env.NODE_TEST_CONTEXT)
  );
}

const shortSha = (sha: string | null | undefined): string => (sha ?? "").slice(0, 7);

/** Parses `owner/repo` from a GitHub HTTPS or SSH URL, or returns `null`. */
export function parseGitHubRepo(url: string | null | undefined): string | null {
  const match = /github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
    String(url ?? "").trim(),
  );
  return match ? `${match[1]}/${match[2]}` : null;
}

/** True when `repo` points at upstream T3 Code (`pingdotgg/t3code`), which this fork never updates from. */
export function isUpstreamT3Repo(repo: string | null | undefined): boolean {
  return typeof repo === "string" && repo.trim().toLowerCase() === AGENTVILLE_CODE_UPSTREAM_REPO;
}

function formatCommitTitle(message: string | null | undefined): string {
  const line =
    String(message ?? "")
      .split("\n")[0]
      ?.trim() ?? "";
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
}

interface ExecResult {
  readonly ok: boolean;
  readonly missing: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly error: Error | null;
}

function runCommand(
  cmd: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd: string;
    readonly timeout?: number;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
): Promise<ExecResult> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      cmd,
      [...args],
      {
        cwd: options.cwd,
        timeout: options.timeout ?? 30_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        env: { ...options.env, GIT_TERMINAL_PROMPT: "0" },
      },
      (err, stdout, stderr) => {
        const missing =
          err !== null &&
          typeof err === "object" &&
          "code" in err &&
          (err as NodeJS.ErrnoException).code === "ENOENT";
        resolve({
          ok: err === null,
          missing,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          error: err,
        });
      },
    );
  });
}

function commandTail(result: ExecResult): string {
  return (
    `${result.stderr}\n${result.stdout}`
      .trim()
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .pop() ??
    result.error?.message ??
    "failed"
  ).slice(0, 300);
}

export interface ForkUpdateChange {
  readonly short: string;
  readonly title: string;
  readonly date: string | null;
}

export interface ForkUpdateStatus {
  readonly enabled: boolean;
  readonly why?: string;
  readonly repo: string | null;
  readonly targetBranch: string;
  readonly current: {
    readonly sha: string;
    readonly short: string;
    readonly branch: string | null;
  } | null;
  readonly latest?: {
    readonly sha: string;
    readonly short: string;
    readonly date: string | null;
  };
  readonly behindBy: number;
  readonly changes: ReadonlyArray<ForkUpdateChange>;
  readonly canApply: boolean;
  readonly applyBlocked?: string;
  readonly note?: string;
  readonly error?: string;
  readonly commands: ReadonlyArray<string>;
  readonly applying: boolean;
  readonly checkedAt: number | null;
  readonly nextCheckAt: number | null;
  readonly checkIntervalMs: number;
}

export interface ForkUpdateStep {
  readonly name: string;
  readonly ok: boolean;
  readonly skipped?: boolean;
}

export interface ForkUpdateApplyResult {
  readonly ok: boolean;
  readonly dryRun?: boolean;
  readonly updated?: boolean;
  readonly sha?: string;
  readonly short?: string;
  readonly error?: string;
  readonly steps: ReadonlyArray<ForkUpdateStep>;
  readonly plannedCommands?: ReadonlyArray<string>;
}

export interface CreateForkUpdaterOptions {
  readonly root?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof globalThis.fetch;
  readonly git?: string;
  readonly vp?: string;
  readonly now?: () => number;
  readonly branch?: string;
  readonly allowTestRootUpdate?: boolean;
}

export interface ForkUpdater {
  readonly dir: string;
  readonly start: () => Promise<void>;
  readonly stop: () => void;
  readonly status: () => Promise<ForkUpdateStatus>;
  readonly check: (options?: { readonly fresh?: boolean }) => Promise<ForkUpdateStatus>;
  readonly apply: (options?: { readonly dryRun?: boolean }) => Promise<ForkUpdateApplyResult>;
}

export function createForkUpdater(options: CreateForkUpdaterOptions = {}): ForkUpdater {
  const env = options.env ?? process.env;
  const dir = NodePath.resolve(options.root ?? env.AGENTVILLE_CODE_UPDATE_DIR ?? REPO_ROOT);
  const apiBase = (env.AGENTVILLE_CODE_UPDATE_API ?? DEFAULT_GITHUB_API).replace(/\/+$/, "");
  const rawBranch = options.branch ?? env.AGENTVILLE_CODE_UPDATE_BRANCH ?? DEFAULT_FORK_BRANCH;
  const targetBranch = VALID_BRANCH_RE.test(rawBranch) ? rawBranch : DEFAULT_FORK_BRANCH;
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const gitBin = options.git ?? "git";
  const vpBin = options.vp ?? "vp";
  const now = options.now ?? Date.now;

  const state: {
    enabled: boolean;
    why: string | null;
    repo: string | null;
    originRepo: string | null;
    current: string | null;
    branch: string | null;
    latest: { readonly sha: string; readonly short: string; readonly date: string | null } | null;
    behindBy: number;
    changes: ReadonlyArray<ForkUpdateChange>;
    compare: string | null;
    dirty: boolean;
    note: string | null;
    error: string | null;
    checkedAt: number | null;
    nextAt: number | null;
    applying: boolean;
  } = {
    enabled: true,
    why: null,
    repo: null,
    originRepo: null,
    current: null,
    branch: null,
    latest: null,
    behindBy: 0,
    changes: [],
    compare: null,
    dirty: false,
    note: null,
    error: null,
    checkedAt: null,
    nextAt: null,
    applying: false,
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<void> | null = null;
  let ready: Promise<boolean> | null = null;
  let started = false;

  const git = (args: ReadonlyArray<string>, opts?: { readonly timeout?: number }) =>
    runCommand(gitBin, ["--no-optional-locks", ...args], { cwd: dir, env, ...opts });

  const disable = (why: string): false => {
    state.enabled = false;
    state.why = why;
    return false;
  };

  async function readLocal(): Promise<boolean> {
    const head = await git(["rev-parse", "HEAD"]);
    if (!head.ok) return false;
    state.current = head.stdout.trim();
    const branchResult = await git(["symbolic-ref", "--short", "-q", "HEAD"]);
    state.branch = branchResult.ok ? branchResult.stdout.trim() : null;
    const statusResult = await git(["status", "--porcelain", "--untracked-files=no"]);
    state.dirty = !statusResult.ok || statusResult.stdout.trim() !== "";
    return true;
  }

  async function init(): Promise<boolean> {
    if (env.AGENTVILLE_CODE_UPDATE_CHECK === "0") {
      return disable("Update checks are turned off (AGENTVILLE_CODE_UPDATE_CHECK=0).");
    }
    if (isTestEnv(env) && !env.AGENTVILLE_CODE_UPDATE_API && options.fetch === undefined) {
      return disable("Update checks are off in tests without an injected API endpoint.");
    }
    if (!NodeFS.existsSync(NodePath.join(dir, ".git"))) {
      return disable("This copy of Agentville Code is not a git checkout.");
    }
    const version = await git(["--version"], { timeout: 10_000 });
    if (version.missing) {
      return disable("git was not found, so Agentville Code cannot check for updates.");
    }
    if (!(await readLocal())) {
      return disable("Could not read this checkout's git history.");
    }

    const origin = await git(["remote", "get-url", "origin"]);
    state.originRepo = origin.ok ? parseGitHubRepo(origin.stdout) : null;

    const envRepo = env.AGENTVILLE_CODE_UPDATE_REPO?.trim();
    const requestedRepo = envRepo && VALID_REPO_RE.test(envRepo) ? envRepo : state.originRepo;

    if (!requestedRepo) {
      return disable(
        "Could not determine a GitHub fork repository from the checkout's origin remote.",
      );
    }
    if (isUpstreamT3Repo(requestedRepo)) {
      return disable(
        `Refusing to check upstream ${AGENTVILLE_CODE_UPSTREAM_REPO}; Agentville Code only updates from its fork's own origin.`,
      );
    }
    if (state.originRepo !== null && isUpstreamT3Repo(state.originRepo)) {
      return disable(
        `Refusing to update because origin points to upstream ${AGENTVILLE_CODE_UPSTREAM_REPO}.`,
      );
    }

    state.repo = requestedRepo;
    return true;
  }

  async function getJson(apiPath: string): Promise<Response> {
    return fetchImpl(`${apiBase}${apiPath}`, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": USER_AGENT,
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(15_000),
    });
  }

  function isRateLimited(res: Response): boolean {
    return (
      res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0")
    );
  }

  function rateLimitedUntil(res: Response): number {
    const currentTime = now();
    const resetMs = Number(res.headers.get("x-ratelimit-reset")) * 1000;
    const retryAfterMs = Number(res.headers.get("retry-after")) * 1000;
    return Math.max(
      currentTime + UPDATE_MIN_RATE_LIMIT_MS,
      Number.isFinite(resetMs) ? resetMs : 0,
      Number.isFinite(retryAfterMs) ? currentTime + retryAfterMs : 0,
    );
  }

  function schedule(delayMs: number): void {
    if (timer !== null) clearTimeout(timer);
    state.nextAt = now() + delayMs;
    if (!started) return;
    timer = setTimeout(
      () => {
        void check().catch(() => {});
      },
      Math.max(1000, delayMs),
    );
    timer.unref?.();
  }

  async function compare(baseSha: string): Promise<{
    readonly res: Response;
    readonly body: Record<string, unknown> | null;
  }> {
    const res = await getJson(
      `/repos/${state.repo}/compare/${encodeURIComponent(baseSha)}...${encodeURIComponent(targetBranch)}`,
    );
    const body = res.ok ? ((await res.json()) as Record<string, unknown>) : null;
    return { res, body };
  }

  async function doCheck(): Promise<void> {
    if (!(await readLocal())) {
      state.error = "Could not read this checkout's git history.";
      schedule(UPDATE_OFFLINE_RETRY_MS);
      return;
    }
    try {
      let { res, body } = await compare(state.current!);
      let unknownLocal = false;
      if (res.status === 404) {
        unknownLocal = true;
        const known = await git(["merge-base", "HEAD", `refs/remotes/origin/${targetBranch}`]);
        if (known.ok && known.stdout.trim()) {
          ({ res, body } = await compare(known.stdout.trim()));
        }
      }
      if (isRateLimited(res)) {
        const until = rateLimitedUntil(res);
        state.error = "GitHub rate-limited the update check; retrying later.";
        schedule(until - now());
        return;
      }
      if (!res.ok && !(unknownLocal && res.status === 404)) {
        state.error =
          res.status === 404
            ? `GitHub repository ${state.repo} or branch ${targetBranch} was not found.`
            : `GitHub answered ${String(res.status)}.`;
        schedule(res.status >= 500 ? UPDATE_OFFLINE_RETRY_MS : UPDATE_CHECK_INTERVAL_MS);
        return;
      }

      state.error = null;
      state.checkedAt = now();
      if (!res.ok || body === null) {
        state.compare = "local";
        state.latest = null;
        state.behindBy = 0;
        state.changes = [];
        state.note = `This checkout has local commits not on ${state.repo} (${targetBranch}).`;
        schedule(UPDATE_CHECK_INTERVAL_MS);
        return;
      }

      const rawCommits = Array.isArray(body.commits)
        ? (body.commits as ReadonlyArray<Record<string, unknown>>)
        : [];
      const behindBy = Number(body.ahead_by) || 0;
      let latestCommit = rawCommits[rawCommits.length - 1];
      if (behindBy > rawCommits.length) {
        const headRes = await getJson(
          `/repos/${state.repo}/commits/${encodeURIComponent(targetBranch)}`,
        );
        if (headRes.ok) {
          latestCommit = (await headRes.json()) as Record<string, unknown>;
        }
      }

      const compareStatus = unknownLocal ? "local" : String(body.status ?? "");
      state.compare = compareStatus;
      state.behindBy = compareStatus === "behind" || compareStatus === "identical" ? 0 : behindBy;

      const latestSha = typeof latestCommit?.sha === "string" ? latestCommit.sha : null;
      const latestMeta =
        latestCommit && typeof latestCommit.commit === "object" && latestCommit.commit !== null
          ? (latestCommit.commit as Record<string, unknown>)
          : null;
      const latestDate =
        readCommitDate(latestMeta?.committer) ?? readCommitDate(latestMeta?.author) ?? null;

      state.latest =
        state.behindBy > 0 && latestSha
          ? { sha: latestSha, short: shortSha(latestSha), date: latestDate }
          : { sha: state.current!, short: shortSha(state.current), date: null };

      state.changes =
        state.behindBy > 0
          ? rawCommits
              .slice(-MAX_CHANGES)
              .reverse()
              .map((entry) => {
                const commit =
                  typeof entry.commit === "object" && entry.commit !== null
                    ? (entry.commit as Record<string, unknown>)
                    : null;
                return {
                  short: shortSha(typeof entry.sha === "string" ? entry.sha : ""),
                  title: formatCommitTitle(
                    typeof commit?.message === "string" ? commit.message : "",
                  ),
                  date: readCommitDate(commit?.committer) ?? readCommitDate(commit?.author) ?? null,
                };
              })
          : [];

      state.note =
        compareStatus === "local"
          ? `Your copy has local commits not on ${state.repo}/${targetBranch}.`
          : compareStatus === "diverged"
            ? `Your copy has diverged from ${state.repo}/${targetBranch}.`
            : compareStatus === "behind"
              ? `Your copy is ahead of ${state.repo}/${targetBranch}.`
              : null;

      schedule(UPDATE_CHECK_INTERVAL_MS);
    } catch {
      state.error = "Could not reach GitHub to check for updates.";
      schedule(UPDATE_OFFLINE_RETRY_MS);
    }
  }

  function applyBlockedReason(busy = state.applying): string | null {
    if (!state.enabled) return state.why ?? "Update checks are disabled.";
    if (busy) return "An update is already running.";
    if (isTestEnv(env) && dir === REPO_ROOT && options.allowTestRootUpdate !== true) {
      return "Updating this repository checkout is disabled in tests.";
    }
    if (state.behindBy <= 0) return "Already up to date.";
    if (state.branch !== targetBranch) {
      return state.branch
        ? `You are on branch "${state.branch}", not "${targetBranch}".`
        : "Your checkout is in detached HEAD state.";
    }
    if (state.dirty) return "Your checkout has uncommitted tracked edits.";
    if (state.compare === "local" || state.compare === "diverged") {
      return `Your copy has commits that are not on ${state.repo}/${targetBranch}.`;
    }
    if (state.compare !== "ahead") {
      return "Agentville Code cannot fast-forward this checkout.";
    }
    if (
      state.originRepo !== null &&
      state.repo !== null &&
      state.originRepo.toLowerCase() !== state.repo.toLowerCase()
    ) {
      return `Your origin remote (${state.originRepo}) does not match ${state.repo}.`;
    }
    return null;
  }

  function buildStatus(): ForkUpdateStatus {
    const whyBlocked = applyBlockedReason();
    return {
      enabled: state.enabled,
      ...(state.why ? { why: state.why } : {}),
      repo: state.repo,
      targetBranch,
      current: state.current
        ? { sha: state.current, short: shortSha(state.current), branch: state.branch }
        : null,
      ...(state.latest ? { latest: state.latest } : {}),
      behindBy: state.behindBy,
      changes: state.changes,
      canApply: whyBlocked === null,
      ...(whyBlocked ? { applyBlocked: whyBlocked } : {}),
      ...(state.note ? { note: state.note } : {}),
      ...(state.error ? { error: state.error } : {}),
      commands: state.enabled
        ? [
            `cd ${JSON.stringify(dir)}`,
            ...(state.branch && state.branch !== targetBranch
              ? [`git switch ${targetBranch}`]
              : []),
            `git pull --ff-only origin ${targetBranch}`,
            `${vpBin} i --frozen-lockfile`,
            `${vpBin} run build:desktop`,
          ]
        : [],
      applying: state.applying,
      checkedAt: state.checkedAt,
      nextCheckAt: started ? state.nextAt : null,
      checkIntervalMs: UPDATE_CHECK_INTERVAL_MS,
    };
  }

  async function check(checkOptions?: { readonly fresh?: boolean }): Promise<ForkUpdateStatus> {
    const fresh = checkOptions?.fresh ?? true;
    if (!(await (ready ??= init()))) return buildStatus();
    if (
      !fresh ||
      (state.checkedAt !== null && now() - state.checkedAt < UPDATE_MIN_FRESH_MS && !isTestEnv(env))
    ) {
      return buildStatus();
    }
    inflight ??= doCheck().finally(() => {
      inflight = null;
    });
    await inflight;
    return buildStatus();
  }

  async function apply(applyOptions?: {
    readonly dryRun?: boolean;
  }): Promise<ForkUpdateApplyResult> {
    const dryRun = applyOptions?.dryRun === true;
    if (!(await (ready ??= init()))) {
      return { ok: false, dryRun, error: state.why ?? "Updater disabled.", steps: [] };
    }
    if (state.applying) {
      return { ok: false, dryRun, error: "An update is already running.", steps: [] };
    }

    await readLocal();
    const blocked = applyBlockedReason(false);
    if (blocked !== null) {
      return { ok: false, dryRun, error: blocked, steps: [] };
    }

    const plannedCommands = [
      `git pull --ff-only --no-rebase origin ${targetBranch}`,
      `${vpBin} i --frozen-lockfile (if pnpm-lock.yaml changed)`,
      `${vpBin} run build:desktop`,
    ];

    if (dryRun) {
      const targetSha = state.latest?.sha ?? state.current;
      return {
        ok: true,
        dryRun: true,
        ...(targetSha ? { sha: targetSha } : {}),
        short: state.latest?.short ?? shortSha(state.current),
        steps: plannedCommands.map((name) => ({ name, ok: true, skipped: true })),
        plannedCommands,
      };
    }

    state.applying = true;
    const steps: ForkUpdateStep[] = [];
    const record = (name: string, result: ExecResult): boolean => {
      steps.push({ name, ok: result.ok });
      return result.ok;
    };

    try {
      const before = state.current!;
      const pull = await git(["pull", "--ff-only", "--no-rebase", "origin", targetBranch], {
        timeout: 180_000,
      });
      if (!record(`git pull --ff-only origin ${targetBranch}`, pull)) {
        const afterHead = (await git(["rev-parse", "HEAD"])).stdout.trim();
        if (afterHead && afterHead !== before) {
          await git(["reset", "--keep", before]);
        }
        await readLocal();
        return { ok: false, error: `git pull failed: ${commandTail(pull)}`, steps };
      }

      await readLocal();
      const lockDiff = await git([
        "diff",
        "--name-only",
        before,
        state.current!,
        "--",
        "pnpm-lock.yaml",
      ]);
      if (lockDiff.stdout.trim().length > 0) {
        const install = await runCommand(vpBin, ["i", "--frozen-lockfile"], {
          cwd: dir,
          env,
          timeout: 15 * 60_000,
        });
        if (!record(`${vpBin} i --frozen-lockfile`, install)) {
          return {
            ok: false,
            updated: true,
            error: `Code updated, but install failed: ${commandTail(install)}`,
            steps,
          };
        }
      }

      const build = await runCommand(vpBin, ["run", "build:desktop"], {
        cwd: dir,
        env,
        timeout: 15 * 60_000,
      });
      if (!record(`${vpBin} run build:desktop`, build)) {
        return {
          ok: false,
          updated: true,
          error: `Code updated, but build failed: ${commandTail(build)}`,
          steps,
        };
      }

      state.behindBy = 0;
      state.changes = [];
      state.compare = "identical";
      state.latest = { sha: state.current!, short: shortSha(state.current), date: null };
      state.note = null;

      return {
        ok: true,
        sha: state.current!,
        short: shortSha(state.current),
        steps,
      };
    } finally {
      state.applying = false;
    }
  }

  return {
    dir,
    async start() {
      started = true;
      if (!(await (ready ??= init()))) return;
      const delay = Number(env.AGENTVILLE_CODE_UPDATE_DELAY_MS);
      schedule(Number.isFinite(delay) && delay >= 0 ? delay : UPDATE_FIRST_CHECK_DELAY_MS);
    },
    stop() {
      started = false;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
    async status() {
      await (ready ??= init());
      return buildStatus();
    },
    check,
    apply,
  };
}

function readCommitDate(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("date" in value)) return null;
  const date = (value as { readonly date?: unknown }).date;
  return typeof date === "string" ? date : null;
}

export interface UpdateCliArgs {
  readonly subcommand: "status" | "check" | "apply";
  readonly dryRun: boolean;
  readonly json: boolean;
  readonly help: boolean;
  readonly root?: string;
}

export function parseUpdateCliArgs(argv: ReadonlyArray<string>): UpdateCliArgs {
  let subcommand: "status" | "check" | "apply" = "status";
  let seenSubcommand = false;
  let dryRun = false;
  let json = false;
  let help = false;
  let root: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--dir") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) throw new Error("--dir requires a path argument.");
      root = next;
    } else if (!seenSubcommand && (arg === "status" || arg === "check" || arg === "apply")) {
      subcommand = arg;
      seenSubcommand = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    subcommand,
    dryRun,
    json,
    help,
    ...(root !== undefined ? { root } : {}),
  };
}

const USAGE = `Usage: node scripts/agentville/update.ts [status|check|apply] [options]

Check or apply updates from Agentville Code's own git origin (never upstream ${AGENTVILLE_CODE_UPSTREAM_REPO}).

Commands:
  status      Show local checkout and updater status (no network call)
  check       Query the fork's GitHub origin for new commits on the fork branch
  apply       Fast-forward, reinstall if lockfile changed, and rebuild

Options:
  --dir <path>   Checkout path (default: this repository)
  --dry-run      With apply, show planned commands without modifying git or running builds
  --json         Print JSON output
  -h, --help     Show this help message
`;

if (import.meta.main) {
  try {
    const args = parseUpdateCliArgs(process.argv.slice(2));
    if (args.help) {
      process.stdout.write(USAGE);
      process.exit(0);
    }
    const updater = createForkUpdater(args.root ? { root: args.root } : {});
    if (args.subcommand === "status") {
      const result = await updater.status();
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else if (args.subcommand === "check") {
      const result = await updater.check({ fresh: true });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (result.error) process.exitCode = 1;
    } else {
      await updater.check({ fresh: true });
      const result = await updater.apply({ dryRun: args.dryRun });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.ok) process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(`update: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
