/**
 * Pure domain logic for the Accounts menu, account rows, reset-proximity glow, tally, free-reset
 * summary, and row action items. Mirrors upstream `free-reset-view.js`, `reset-glow.js`,
 * `acct-count.js`, `acct-items.js`, and `account.js` helpers with no DOM access.
 */
import type {
  AccountResets,
  AccountsApiError,
  AccountsListResponse,
  AccountUsageEntry,
  FreeResetGrant,
  SavedAccount,
  UsageWindow,
} from "@t3tools/agentville-client";
import { mSource, msg, type M } from "gt-react";

import { time } from "../usage/display";

export type MessageResolver = M;

export const LOGIN_CMD = "claude auth login";
export const RELOGIN_CMD = "claude auth logout && claude auth login";

const PLAN_LABELS: Readonly<Record<string, string>> = {
  max: "Max",
  pro: "Pro",
  team: "Team",
  enterprise: "Enterprise",
  free: "Free",
};

export function planLabel(subscriptionType: string | null | undefined): string {
  if (!subscriptionType) return "";
  return PLAN_LABELS[subscriptionType] ?? subscriptionType;
}

/** "resets in 3h" style: minutes under an hour, days from two days on. */
export function formatUntil(
  at: number,
  now = Date.now(),
  resolve: MessageResolver = mSource,
): string {
  const ms = at - now;
  if (ms <= 60_000) return resolve(msg("under a minute"));
  if (ms < 3_600_000) return resolve(msg`${{ count: Math.round(ms / 60_000) }}m`);
  return ms < 48 * 3_600_000
    ? resolve(msg`${{ count: Math.round(ms / 3_600_000) }}h`)
    : resolve(msg`${{ count: Math.round(ms / 86_400_000) }}d`);
}

export function formatAgo(
  at: number,
  now = Date.now(),
  resolve: MessageResolver = mSource,
): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  return minutes < 1 ? resolve(msg("just now")) : resolve(msg`${{ count: minutes }} min ago`);
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  full: msg("full reset (5-hour and weekly)"),
  weekly: msg("weekly reset"),
  five_hour: msg("5-hour reset"),
  fable: msg("Fable reset"),
};

export function kindLabel(type: string, resolve: MessageResolver = mSource): string {
  return resolve(KIND_LABELS[type] ?? msg("reset"));
}

export function remainingGrants(
  resets: AccountResets | null | undefined,
  now = Date.now(),
): ReadonlyArray<FreeResetGrant> {
  return (resets?.grants ?? []).filter(
    (grant) => grant.left > 0 && (grant.endsAt == null || grant.endsAt > now),
  );
}

/** Short pill text for when the soonest grant runs out: "until Dec 25", or "ends in 5h" / "ends in 40m" inside a day. */
export function expiresText(
  endsAt: number | null | undefined,
  now = Date.now(),
  resolve: MessageResolver = mSource,
  locale = "en-US",
): string {
  if (endsAt == null) return "";
  const ms = endsAt - now;
  if (ms <= 0) return "";
  if (ms < 3_600_000) {
    return resolve(msg`ends in ${{ count: Math.max(1, Math.floor(ms / 60_000)) }}m`);
  }
  if (ms < 24 * 3_600_000) return resolve(msg`ends in ${{ count: Math.floor(ms / 3_600_000) }}h`);
  const date = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(endsAt);
  return resolve(msg`until ${{ date }}`);
}

export interface ResetSummary {
  readonly count: number;
  readonly soonest: number | null;
  readonly expires: string;
  readonly pill: string;
  readonly tip: string;
  readonly usable: boolean;
  readonly urgent: boolean;
}

export function resetSummary(
  resets: AccountResets | null | undefined,
  now = Date.now(),
  resolve: MessageResolver = mSource,
  locale = "en-US",
): ResetSummary | null {
  const grants = remainingGrants(resets, now);
  if (grants.length === 0) return null;
  const deadline = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  let count = 0;
  let soonest: number | null = null;
  const lines = grants.map((grant) => {
    count += grant.left;
    const label = grant.label || kindLabel(grant.type, resolve);
    const parts = [
      resolve(msg`${{ label }}: ${{ left: grant.left }} of ${{ total: grant.total }} left`),
    ];
    if (grant.endsAt != null) {
      if (soonest == null || grant.endsAt < soonest) soonest = grant.endsAt;
      const date = deadline
        .format(grant.endsAt)
        .replace(/\s(AM|PM)$/, (_, period: string) => ` ${period.toLowerCase()}`);
      parts.push(resolve(msg`use by ${{ date }}`));
    }
    if (grant.needsLimit) parts.push(resolve(msg("only at a limit")));
    if (!grant.usableNow) {
      parts.push(
        grant.why
          ? resolve(msg`not usable now (${{ reason: grant.why }})`)
          : resolve(msg("not usable now")),
      );
    }
    return parts.join(" · ");
  });
  lines.push(
    resolve(
      msg("Agentville uses one automatically before the shared pool when every account is out."),
    ),
  );
  const expires = expiresText(soonest, now, resolve, locale);
  const title = count === 1 ? resolve(msg("Free reset")) : resolve(msg`${{ count }} free resets`);
  return {
    count,
    soonest,
    expires,
    pill: title + (soonest != null ? ` · ${expires}` : ""),
    tip: lines.join("\n"),
    usable: grants.some((grant) => grant.usableNow),
    urgent: soonest != null && soonest - now < 48 * 3_600_000,
  };
}

export const CLAUDE_USAGE_URL = "https://claude.ai/settings/usage";

/** Where a reset is spent: Claude Code's /limit-reset only works at a limit ("code"); below it, claude.ai ("web"). */
export function resetRoute(
  reading: Pick<AccountUsageEntry, "fiveHour" | "weekly" | "resets"> | null | undefined,
): "code" | "web" {
  const full = (w: UsageWindow | null | undefined) => Boolean(w && !w.none && w.used >= 100);
  return reading?.resets?.atLimit || full(reading?.fiveHour) || full(reading?.weekly)
    ? "code"
    : "web";
}

const WATCH_TEXT: Readonly<Record<string, string>> = {
  watching: msg("Watching for the free reset…"),
  used: msg("Free reset used"),
  "not-seen": msg("Not seen yet. Check claude.ai"),
};

/** The row's line about a reset being spent on claude.ai; empty for no watch or an unknown state. */
export function watchText(state: string | undefined, resolve: MessageResolver = mSource): string {
  const text = state === undefined ? undefined : WATCH_TEXT[state];
  return text ? resolve(text) : "";
}

const OUT_AT = 98;
export const WINDOW_MS = {
  fiveHour: 5 * 3_600_000,
  weekly: 7 * 86_400_000,
} as const;
const WEEK_FULL_AT_DAY = 0.75;
const WEEK_CURVE = Math.log(1 - WEEK_FULL_AT_DAY) / Math.log(1 / 7);
export const LOW_PRIORITY_OUT_AT = 87;
const SHOW_ABOVE = 90;

const isWindowOut = (w: UsageWindow | null | undefined): boolean =>
  Boolean(w && !w.none && Number(w.used) >= OUT_AT);

const isWindowShown = (w: UsageWindow | null | undefined, lowPriority: boolean): boolean =>
  Boolean(
    w &&
    !w.none &&
    (lowPriority ? Number(w.used) >= LOW_PRIORITY_OUT_AT : Number(w.used) > SHOW_ABOVE),
  );

export interface ResetGlow {
  readonly state: "week" | "five";
  readonly progress: number;
  readonly resetsAt: number;
  readonly low?: true;
  readonly reserved?: true;
}

export function resetGlow(
  usage: Pick<AccountUsageEntry, "fiveHour" | "weekly" | "error"> | null | undefined,
  now = Date.now(),
  { lowPriority = false }: { readonly lowPriority?: boolean } = {},
): ResetGlow | null {
  if (!usage || usage.error) return null;
  const fiveFirst = !lowPriority && isWindowOut(usage.fiveHour) && !isWindowOut(usage.weekly);
  const key: "weekly" | "fiveHour" | null =
    !fiveFirst && isWindowShown(usage.weekly, lowPriority)
      ? "weekly"
      : isWindowShown(usage.fiveHour, lowPriority)
        ? "fiveHour"
        : null;
  if (!key) return null;
  const window = usage[key];
  const at = Number(window?.resetsAt);
  const known = Number.isFinite(at) && at > 0;
  const left = known ? Math.min(1, Math.max(0, (at - now) / WINDOW_MS[key])) : 1;
  const progress = known ? (key === "weekly" ? 1 - left ** WEEK_CURVE : 1 - left) : 0;
  const notOut = !isWindowOut(window);
  return {
    state: key === "weekly" ? "week" : "five",
    progress,
    resetsAt: known ? at : 0,
    ...(notOut && lowPriority ? { reserved: true as const } : {}),
    ...(notOut && !lowPriority ? { low: true as const } : {}),
  };
}

export function glowText(
  glow: ResetGlow,
  now = Date.now(),
  resolve: MessageResolver = mSource,
): string {
  const time = glow.resetsAt ? formatUntil(glow.resetsAt, now, resolve) : "";
  if (glow.reserved) {
    return time
      ? resolve(msg`10% kept for you · back in ${{ time }}`)
      : resolve(msg("10% kept for you · back time unknown"));
  }
  const week = glow.state === "week";
  if (glow.low) {
    if (!time) {
      return week
        ? resolve(msg("week almost out · reset time unknown"))
        : resolve(msg("5-hour almost out · reset time unknown"));
    }
    return week
      ? resolve(msg`week almost out · resets in ${{ time }}`)
      : resolve(msg`5-hour almost out · resets in ${{ time }}`);
  }
  if (!time) {
    return week
      ? resolve(msg("week out · back time unknown"))
      : resolve(msg("5-hour out · back time unknown"));
  }
  return week
    ? resolve(msg`week out · back in ${{ time }}`)
    : resolve(msg`5-hour out · back in ${{ time }}`);
}

export function glowTip(
  glow: ResetGlow,
  now = Date.now(),
  resolve: MessageResolver = mSource,
): string {
  const text = glowText(glow, now, resolve);
  if (glow.low) {
    return glow.state === "week"
      ? resolve(
          msg`Weekly limit almost reached; ${{ text }}. The tint fills as the window nears its reset.`,
        )
      : resolve(
          msg`5-hour limit almost reached; ${{ text }}. The tint fills as the window nears its reset.`,
        );
  }
  if (glow.reserved) {
    return resolve(
      msg`${{ text }}. Agentville stops using a low-priority account here so you always have some left.`,
    );
  }
  return glow.state === "week"
    ? resolve(
        msg`Weekly limit reached; ${{ text }}. The tint fills as the week window nears its reset.`,
      )
    : resolve(
        msg`5-hour limit reached; ${{ text }}. The tint fills as the window nears its reset.`,
      );
}

export interface AccountTally {
  readonly total: number;
  readonly up: number;
  readonly known: number;
}

export function accountTally(
  accounts: ReadonlyArray<SavedAccount> = [],
  usage: ReadonlyMap<string, AccountUsageEntry> = new Map(),
  now = Date.now(),
): AccountTally {
  let up = 0;
  let known = 0;
  for (const account of accounts) {
    const reading = usage.get(account.id);
    if (!reading || reading.error) continue;
    known++;
    const glow = resetGlow(reading, now, {
      lowPriority: Boolean(account.lowPriority) && account.orgKind === "personal",
    });
    if (!glow || (glow.low && !glow.reserved)) up++;
  }
  return { total: accounts.length, up, known };
}

export function formatTallyText(
  { total, up, known }: AccountTally,
  resolve: MessageResolver = mSource,
): string {
  if (total === 0) return "";
  if (known > 0) return resolve(msg`${{ up }} of ${{ total }} up`);
  return total === 1 ? resolve(msg("1 account")) : resolve(msg`${{ total }} accounts`);
}

export function formatTallyTip(
  { total, known }: AccountTally,
  resolve: MessageResolver = mSource,
): string {
  if (known < total) {
    return resolve(
      msg`Claude accounts with usage left right now (not out on the 5-hour or weekly limit). Almost-out accounts count as up; a low-priority account held at its reserve does not. Usage not loaded yet for ${{ count: total - known }}.`,
    );
  }
  return resolve(
    msg`Claude accounts with usage left right now (not out on the 5-hour or weekly limit). Almost-out accounts count as up; a low-priority account held at its reserve does not.`,
  );
}

export const LOW_PRIORITY_TIP = msg(
  "Used only when it would otherwise go to waste: weighted down, but drained before its weekly reset. At least 10% is always left for you",
);

const RELOGIN_TIP = msg(
  "Renew this account's saved login: sign in as it in your browser. What's running doesn't change.",
);

export const RESERVE_TIP = msg(
  "Keep this much of the weekly limit for yourself: Agentville switches away before using it. You can still switch to it by hand.",
);

const FREE_RESET_TIP = msg(
  "Spend one of this account's free limit resets: through Claude Code at a usage limit, otherwise on claude.ai.",
);

export const PILL_Q_TIP = msg("Never used on the work Wi-Fi; preferred everywhere else");

export const PILL_WORK_TIP = msg(
  "Company seat: used only as a last resort, when no personal account has room, and only while its organization has pay-as-you-go (extra usage) turned off. Agentville leaves it at 90% of any limit, or when its usage can't be read.",
);

export type AccountRowActionId =
  | "rename"
  | "quarantine"
  | "lowpriority"
  | "reserve"
  | "relogin"
  | "free-reset"
  | "remove";

export type AccountMenuItem =
  | {
      readonly sep: true;
    }
  | {
      readonly sep?: false;
      readonly act: AccountRowActionId;
      readonly label: string;
      readonly popup?: boolean;
      readonly danger?: boolean;
      readonly title?: string;
    };

export function accountMenuItems(
  account: Pick<
    SavedAccount,
    "quarantine" | "lowPriority" | "weeklyReserve" | "provider" | "signedIn"
  > & { readonly freeReset?: boolean },
  resolve: MessageResolver = mSource,
): ReadonlyArray<AccountMenuItem> {
  const items: Array<AccountMenuItem> = [
    { act: "rename", label: resolve(msg("Rename")), popup: true },
    {
      act: "quarantine",
      label: account.quarantine ? resolve(msg("Make regular")) : resolve(msg("Quarantine")),
    },
    {
      act: "lowpriority",
      label: account.lowPriority
        ? resolve(msg("Make regular priority"))
        : resolve(msg("Low priority")),
      title: resolve(LOW_PRIORITY_TIP),
    },
    {
      act: "reserve",
      label: account.weeklyReserve
        ? resolve(msg`Weekly reserve: ${{ percent: account.weeklyReserve }}%…`)
        : resolve(msg("Reserve weekly usage…")),
      popup: true,
      title: resolve(RESERVE_TIP),
    },
  ];
  if (!account.provider || account.provider === "claude") {
    items.push({
      act: "relogin",
      label: resolve(msg("Sign in again…")),
      title: resolve(RELOGIN_TIP),
    });
  }
  if (account.freeReset) {
    items.push({
      act: "free-reset",
      label: resolve(msg("Use free reset…")),
      popup: true,
      title: resolve(FREE_RESET_TIP),
    });
  }
  if (!account.signedIn) {
    items.push(
      { sep: true },
      { act: "remove", label: resolve(msg("Remove")), danger: true, popup: true },
    );
  }
  return items;
}

const isLoginExpired = (usage: Pick<AccountUsageEntry, "error"> | null | undefined): boolean =>
  typeof usage?.error === "string" && usage.error.startsWith("Login expired");

export const needsSignIn = (usage: Pick<AccountUsageEntry, "error"> | null | undefined): boolean =>
  isLoginExpired(usage) ||
  (typeof usage?.error === "string" &&
    /^(Couldn't refresh the login|Saved login is missing|Not signed in)/.test(usage.error));

const DAY_MS = 24 * 3_600_000;
const signInDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * By when to sign an account in again, from 7 days before; `soon` within the last 3. Null while
 * it is too early to say, or the date is unknown. English in every language, its date too.
 */
export function signInEnds(
  signIn: SavedAccount["signIn"],
  now: number,
): { readonly text: string; readonly tip: string; readonly soon: boolean } | null {
  if (!signIn || signIn.by - now > 7 * DAY_MS) return null;
  const { by, end } = signIn;
  const [from, to] = [signInDate.format(by), signInDate.format(end)];
  const when =
    now < by
      ? `by ${from}`
      : `now: this sign-in ${now < end ? "can end at any time" : "has reached its end date"}`;
  return {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- English for now
    text: `Sign in again ${when}`,
    tip: `Claude Code says this sign-in ends between ${from} and ${to}. Only signing in again moves that.`,
    soon: by - now <= 3 * DAY_MS,
  };
}

/**
 * Why the engine put a switch back before it touched a job, from its one English sentence. Null for
 * anything else, whose whole reason is then shown.
 */
export function unconfirmedLogin(
  reason: string | null | undefined,
): { readonly cause: string; readonly signIn: boolean } | null {
  const cause = /^The new login couldn't be confirmed \((.+)\); everything was put back$/.exec(
    reason ?? "",
  )?.[1];
  if (!cause) return null;
  // The others are a store or a network that did not answer: the login may be fine.
  return { cause, signIn: /different account|no login stored|login rejected/.test(cause) };
}

export function reserveValidation(
  value: string,
  resolve: MessageResolver = mSource,
): {
  readonly ok: boolean;
  readonly n: number | null;
  readonly hint: string;
} {
  const trimmed = value.trim();
  const n = Number(trimmed);
  if (!trimmed || !Number.isInteger(n) || n < 0 || n > 90) {
    return { ok: false, n: null, hint: resolve(msg("Enter a whole number from 0 to 90")) };
  }
  return {
    ok: true,
    n,
    hint: n
      ? resolve(msg`Agentville stops using it when about ${{ percent: n }}% of the week is left`)
      : resolve(msg("No reserve")),
  };
}

export function tooBigText(
  size: number | null | undefined,
  max: number | null | undefined,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`Can't switch accounts: your Claude login entry is too big (${{ size: size ?? "?" }} of ${{ max: max ?? 65536 }}). Sign out of MCP servers you don't use to make room.`,
  );
}

export function formatApiError(
  error: AccountsApiError,
  resolve: MessageResolver = mSource,
): string {
  if (error.network) return resolve(msg("the Agentville server isn't reachable"));
  if (error.code === "too_big") return tooBigText(error.size, error.max, resolve);
  return error.message;
}

/**
 * Why the engine can't switch accounts by itself; too big a login has its own text. `pool`: said in
 * a menu that offers the pool, which the engine never takes by itself.
 */
export function blockedText(
  blocked: { readonly why?: string | null | undefined; readonly until?: number | null | undefined },
  resolve: MessageResolver = mSource,
  pool = false,
): string {
  const at = Number(blocked.until);
  let reason = String(blocked.why || resolve(msg("no account to switch to"))).replace(
    /[.\s]+$/,
    "",
  );
  if (pool && blocked.why === "all accounts low") {
    reason = resolve(
      msg`${{ reason }} (the pool was not chosen; switch to it by hand from this menu if you want it)`,
    );
  }
  if (at > 0) {
    reason = resolve(msg`${{ reason }} · resumes ~${{ time: time(at) }}`);
  }
  return resolve(msg`Auto-switch can't move: ${{ reason }}`);
}

export function computeTrouble(
  list: AccountsListResponse | null,
  usage: ReadonlyMap<string, AccountUsageEntry>,
  currentId: string | null,
  resolve: MessageResolver = mSource,
): { readonly text: string; readonly blocked?: boolean } {
  const blocked = list?.autoSwitch?.blocked;
  if (blocked && blocked.reason !== "too_big") {
    const pool = list.pool.available && currentId !== "pool";
    return { text: blockedText(blocked, resolve, pool), blocked: true };
  }
  if (!currentId) return { text: "" };
  const reading = usage.get(currentId);
  const high = (
    [
      [msg("5-hour"), reading?.fiveHour],
      [msg("weekly"), reading?.weekly],
    ] as const
  ).filter(([, win]) => Boolean(win && !win.none && Math.round(win.used) >= 95));
  if (high.length > 0) {
    const summary = high
      .map(([name, win]) => `${resolve(name)} ${Math.round(win!.used)}%`)
      .join(", ");
    const out = high.some(([, win]) => Math.round(win!.used) >= 100);
    return {
      text: out
        ? resolve(msg`Active account is out of usage: ${{ summary }}`)
        : resolve(msg`Active account almost out: ${{ summary }}`),
      blocked: false,
    };
  }
  return { text: "" };
}

export function extraUsageTooltip(
  usage: AccountUsageEntry | null | undefined,
  now = Date.now(),
  resolve: MessageResolver = mSource,
): string {
  const groups = Array.isArray(usage?.extra) ? usage.extra : [];
  const one = (label: string, win: UsageWindow | null | undefined): string => {
    if (!win || win.none || !Number.isFinite(Number(win.used))) return "";
    const used = Math.round(win.used);
    if (!win.resetsAt) return resolve(msg`${{ label }}: ${{ used }}% used`);
    const time = formatUntil(win.resetsAt, now, resolve);
    return resolve(msg`${{ label }}: ${{ used }}% used, resets in ${{ time }}`);
  };
  return groups
    .flatMap((group) => {
      const name = group.name || group.label || group.id || resolve(msg("Other"));
      if (group.fiveHour || group.weekly) {
        return [
          one(resolve(msg`${{ name }} 5h`), group.fiveHour),
          one(resolve(msg`${{ name }} weekly`), group.weekly),
        ];
      }
      const win: UsageWindow | null | undefined =
        group.window ??
        (typeof group.used === "number"
          ? {
              used: group.used,
              resetsAt: group.resetsAt ?? null,
              ...(group.none !== undefined ? { none: group.none } : {}),
            }
          : null);
      return [one(name, win)];
    })
    .filter(Boolean)
    .join("\n");
}

export function lastResortNote(
  account: SavedAccount,
  usage: AccountUsageEntry | null | undefined,
  resolve: MessageResolver = mSource,
): { readonly text: string; readonly never: boolean } {
  const extra = usage?.extraUsage;
  const org = account.orgName || resolve(msg("This organization"));
  if (extra && extra.enabled === false) {
    return { text: resolve(msg("last resort")), never: false };
  }
  if (extra && extra.enabled === true) {
    return {
      text: resolve(msg`${{ org }} has pay-as-you-go on, so this seat is never used`),
      never: true,
    };
  }
  return {
    text: resolve(msg`${{ org }}'s pay-as-you-go setting is unknown, so this seat is never used`),
    never: true,
  };
}
