/**
 * Accounts menu and switching contracts (`/api/account*`, `/api/accounts*`, `/api/autoswitch`,
 * `/api/network/work`). Source of truth: `server/account.mjs`, `server/accounts.mjs`,
 * `server/free-reset.mjs`, `server/free-reset-web.mjs`, `server/autoswitch.mjs`, and `server/network.mjs` in the Agentville
 * engine. Unknown fields are ignored so a newer engine never breaks decoding.
 */
import * as Schema from "effect/Schema";

/** The engine's account list, relative to its `/api`. */
export const ACCOUNTS_PATH = "accounts";
export const ACCOUNT_STATUS_PATH = "account";
export const ACCOUNT_SWITCH_PATH = "account/switch";
export const ACCOUNT_UNDO_PATH = "account/undo";
export const ACCOUNTS_USAGE_PATH = "accounts/usage";
export const ACCOUNTS_CAPTURE_PATH = "accounts/capture";
export const ACCOUNTS_ADD_START_PATH = "accounts/add/start";
export const ACCOUNTS_ADD_FINISH_PATH = "accounts/add/finish";
export const ACCOUNTS_ADD_CANCEL_PATH = "accounts/add/cancel";
export const ACCOUNTS_FREE_RESET_PATH = "accounts/free-reset";
export const ACCOUNTS_FREE_RESET_WEB_PATH = "accounts/free-reset-web";
export const AUTOSWITCH_PATH = "autoswitch";
export const NETWORK_WORK_PATH = "network/work";

export const UsageWindow = Schema.Struct({
  used: Schema.Number,
  resetsAt: Schema.NullOr(Schema.Number),
  none: Schema.optionalKey(Schema.Boolean),
});
export type UsageWindow = typeof UsageWindow.Type;

export const UsageWindowEntry = Schema.Struct({
  key: Schema.String,
  used: Schema.Number,
  resetsAt: Schema.NullOr(Schema.Number),
});
export type UsageWindowEntry = typeof UsageWindowEntry.Type;

export const ExtraUsage = Schema.Struct({
  enabled: Schema.Boolean,
  used: Schema.optionalKey(Schema.Number),
  limit: Schema.optionalKey(Schema.Number),
});
export type ExtraUsage = typeof ExtraUsage.Type;

export const FreeResetGrant = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  label: Schema.String,
  left: Schema.Number,
  total: Schema.Number,
  usableNow: Schema.Boolean,
  needsLimit: Schema.optionalKey(Schema.Boolean),
  endsAt: Schema.NullOr(Schema.Number),
  startsAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  clears: Schema.optionalKey(Schema.Array(Schema.String)),
  why: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type FreeResetGrant = typeof FreeResetGrant.Type;

export const AccountResets = Schema.Struct({
  atLimit: Schema.optionalKey(Schema.Boolean),
  grants: Schema.Array(FreeResetGrant),
});
export type AccountResets = typeof AccountResets.Type;

export const ExtraUsageGroup = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  label: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.String),
  fiveHour: Schema.optionalKey(Schema.NullOr(UsageWindow)),
  weekly: Schema.optionalKey(Schema.NullOr(UsageWindow)),
  window: Schema.optionalKey(Schema.NullOr(UsageWindow)),
  used: Schema.optionalKey(Schema.Number),
  resetsAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  none: Schema.optionalKey(Schema.Boolean),
});
export type ExtraUsageGroup = typeof ExtraUsageGroup.Type;

export const AccountUsageEntry = Schema.Struct({
  id: Schema.String,
  fiveHour: Schema.optionalKey(Schema.NullOr(UsageWindow)),
  weekly: Schema.optionalKey(Schema.NullOr(UsageWindow)),
  windows: Schema.optionalKey(Schema.Array(UsageWindowEntry)),
  extraUsage: Schema.optionalKey(Schema.NullOr(ExtraUsage)),
  resets: Schema.optionalKey(Schema.NullOr(AccountResets)),
  extra: Schema.optionalKey(Schema.Array(ExtraUsageGroup)),
  stale: Schema.optionalKey(Schema.Boolean),
  asOf: Schema.optionalKey(Schema.Number),
  checkedAt: Schema.optionalKey(Schema.Number),
  receivedAt: Schema.optionalKey(Schema.Number),
  note: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  /**
   * The saved login is confirmed dead (two refusals at least a minute apart): only signing in
   * again fixes it. Any other `error` may pass on its own.
   */
  loginExpired: Schema.optionalKey(Schema.Boolean),
  provider: Schema.optionalKey(Schema.String),
});
export type AccountUsageEntry = typeof AccountUsageEntry.Type;

export const AccountsUsageResponse = Schema.Struct({
  accounts: Schema.Array(AccountUsageEntry),
});
export type AccountsUsageResponse = typeof AccountsUsageResponse.Type;

export const SavedAccount = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  email: Schema.String,
  subscriptionType: Schema.optionalKey(Schema.NullOr(Schema.String)),
  orgKind: Schema.optionalKey(Schema.NullOr(Schema.String)),
  orgName: Schema.optionalKey(Schema.NullOr(Schema.String)),
  quarantine: Schema.optionalKey(Schema.Boolean),
  lowPriority: Schema.optionalKey(Schema.Boolean),
  weeklyReserve: Schema.optionalKey(Schema.Number),
  active: Schema.optionalKey(Schema.Boolean),
  signedIn: Schema.optionalKey(Schema.Boolean),
  provider: Schema.optionalKey(Schema.String),
});
export type SavedAccount = typeof SavedAccount.Type;

export const NetworkCurrent = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  gateway: Schema.optionalKey(Schema.String),
  work: Schema.Boolean,
});
export type NetworkCurrent = typeof NetworkCurrent.Type;

export const NetworkStatus = Schema.Struct({
  current: NetworkCurrent,
  work: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        label: Schema.optionalKey(Schema.String),
        markedAt: Schema.optionalKey(Schema.Number),
      }),
    ),
  ),
});
export type NetworkStatus = typeof NetworkStatus.Type;

export const AutoSwitchBlocked = Schema.Struct({
  reason: Schema.optionalKey(Schema.String),
  why: Schema.optionalKey(Schema.String),
  until: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  size: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  max: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type AutoSwitchBlocked = typeof AutoSwitchBlocked.Type;

export const KeychainHeadroom = Schema.Struct({
  size: Schema.Number,
  max: Schema.NullOr(Schema.Number),
  left: Schema.NullOr(Schema.Number),
});
export type KeychainHeadroom = typeof KeychainHeadroom.Type;

/** The last automatic switch. `why` is `login_expired` when it left a dead login. */
export const AutoSwitchLast = Schema.Struct({
  at: Schema.Number,
  from: Schema.optionalKey(Schema.NullOr(Schema.String)),
  to: Schema.optionalKey(Schema.NullOr(Schema.String)),
  fromLabel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  toLabel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  why: Schema.optionalKey(Schema.String),
  note: Schema.optionalKey(Schema.String),
  restored: Schema.optionalKey(Schema.Boolean),
  error: Schema.optionalKey(Schema.String),
  /** The target's own login could not be confirmed, so the next account was tried. */
  targetFailed: Schema.optionalKey(Schema.Boolean),
});
export type AutoSwitchLast = typeof AutoSwitchLast.Type;

export const AutoSwitchInfo = Schema.Struct({
  provider: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
  last: Schema.optionalKey(Schema.NullOr(AutoSwitchLast)),
  cooldownUntil: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  blocked: Schema.optionalKey(Schema.NullOr(AutoSwitchBlocked)),
  headroom: Schema.optionalKey(Schema.NullOr(KeychainHeadroom)),
});
export type AutoSwitchInfo = typeof AutoSwitchInfo.Type;

export const ProviderAccountsGroup = Schema.Struct({
  active: Schema.optionalKey(Schema.String),
  accounts: Schema.Array(SavedAccount),
  error: Schema.optionalKey(Schema.String),
  exhausted: Schema.optionalKey(Schema.NullOr(Schema.Struct({ until: Schema.Number }))),
});
export type ProviderAccountsGroup = typeof ProviderAccountsGroup.Type;

/**
 * A free reset the person was sent to claude.ai for. `state` is `watching`, `used` or `not-seen`;
 * it stays an open string so a newer engine never fails the account list.
 */
export const ResetWatch = Schema.Struct({ state: Schema.String });
export type ResetWatch = typeof ResetWatch.Type;

export const AccountsListResponse = Schema.Struct({
  active: Schema.String,
  accounts: Schema.Array(SavedAccount),
  pool: Schema.Struct({ available: Schema.Boolean }),
  login: Schema.Struct({
    present: Schema.Boolean,
    id: Schema.NullOr(Schema.String),
  }),
  adding: Schema.optionalKey(Schema.Boolean),
  network: Schema.optionalKey(Schema.NullOr(NetworkStatus)),
  autoSwitch: Schema.optionalKey(Schema.NullOr(AutoSwitchInfo)),
  /** By saved account id; a finished watch stays listed for an hour. */
  resetWatch: Schema.optionalKey(Schema.Record(Schema.String, ResetWatch)),
  byProvider: Schema.optionalKey(Schema.Record(Schema.String, ProviderAccountsGroup)),
});
export type AccountsListResponse = typeof AccountsListResponse.Type;

export const SwitchPlanJob = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  live: Schema.Boolean,
  model: Schema.optionalKey(Schema.String),
});
export type SwitchPlanJob = typeof SwitchPlanJob.Type;

export const SwitchPlanSession = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  resume: Schema.NullOr(Schema.String),
  note: Schema.optionalKey(Schema.String),
});
export type SwitchPlanSession = typeof SwitchPlanSession.Type;

export const SwitchPlanManaged = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  detail: Schema.String,
});
export type SwitchPlanManaged = typeof SwitchPlanManaged.Type;

export const PendingRestart = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  detail: Schema.optionalKey(Schema.String),
});
export type PendingRestart = typeof PendingRestart.Type;

export const AccountStatusResponse = Schema.Struct({
  profile: Schema.String,
  personalReady: Schema.Union([Schema.Boolean, Schema.Literal("unknown")]),
  poolStashed: Schema.Boolean,
  blocked: Schema.String,
  plan: Schema.optionalKey(
    Schema.Struct({
      jobs: Schema.Array(SwitchPlanJob),
      sessions: Schema.Array(SwitchPlanSession),
      managed: Schema.optionalKey(Schema.Array(SwitchPlanManaged)),
    }),
  ),
  confirm: Schema.String,
  restarts: Schema.optionalKey(Schema.Array(PendingRestart)),
});
export type AccountStatusResponse = typeof AccountStatusResponse.Type;

export const SwitchJobResult = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  verified: Schema.optionalKey(Schema.String),
  restarted: Schema.optionalKey(Schema.String),
});
export type SwitchJobResult = typeof SwitchJobResult.Type;

export const AccountSwitchResponse = Schema.Struct({
  to: Schema.String,
  restored: Schema.Boolean,
  reason: Schema.optionalKey(Schema.String),
  verified: Schema.optionalKey(Schema.Boolean),
  note: Schema.optionalKey(Schema.String),
  results: Schema.Array(SwitchJobResult),
  sessions: Schema.optionalKey(Schema.Array(SwitchPlanSession)),
});
export type AccountSwitchResponse = typeof AccountSwitchResponse.Type;

export const AccountUndoResponse = Schema.Struct({
  profile: Schema.String,
  restoredFrom: Schema.optionalKey(Schema.String),
});
export type AccountUndoResponse = typeof AccountUndoResponse.Type;

export const AccountCaptureResponse = Schema.Struct({
  account: SavedAccount,
});
export type AccountCaptureResponse = typeof AccountCaptureResponse.Type;

export const AccountAddStartResponse = Schema.Struct({
  command: Schema.optionalKey(Schema.String),
  opened: Schema.optionalKey(Schema.Boolean),
  terminal: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});
export type AccountAddStartResponse = typeof AccountAddStartResponse.Type;

export const AccountAddFinishResponse = Schema.Struct({
  account: SavedAccount,
  restored: Schema.optionalKey(Schema.Boolean),
});
export type AccountAddFinishResponse = typeof AccountAddFinishResponse.Type;

export const AccountAddCancelResponse = Schema.Struct({
  restored: Schema.Boolean,
});
export type AccountAddCancelResponse = typeof AccountAddCancelResponse.Type;

export const AccountPatchResponse = Schema.Struct({
  ok: Schema.optionalKey(Schema.Boolean),
  account: Schema.optionalKey(SavedAccount),
});
export type AccountPatchResponse = typeof AccountPatchResponse.Type;

export const AccountRemoveResponse = Schema.Struct({
  removed: Schema.String,
});
export type AccountRemoveResponse = typeof AccountRemoveResponse.Type;

export const FreeResetResponse = Schema.Struct({
  outcome: Schema.String,
  message: Schema.String,
  grant: Schema.optionalKey(Schema.Struct({ id: Schema.String, label: Schema.String })),
});
export type FreeResetResponse = typeof FreeResetResponse.Type;

/** `POST /api/accounts/free-reset-web`: the engine reads that account until the reset shows. */
export const FreeResetWebResponse = ResetWatch;
export type FreeResetWebResponse = typeof FreeResetWebResponse.Type;

export const ProviderAvailability = Schema.Struct({
  id: Schema.String,
  available: Schema.optionalKey(Schema.Boolean),
  why: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type ProviderAvailability = typeof ProviderAvailability.Type;

export const ProvidersStatusResponse = Schema.Struct({
  providers: Schema.Array(ProviderAvailability),
});
export type ProvidersStatusResponse = typeof ProvidersStatusResponse.Type;

export const OpenTerminalResponse = Schema.Struct({
  ok: Schema.Boolean,
  terminal: Schema.optionalKey(Schema.String),
});
export type OpenTerminalResponse = typeof OpenTerminalResponse.Type;

export const MessagePreviewResponse = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  text: Schema.String,
  sent: Schema.String,
  confirm: Schema.String,
});
export type MessagePreviewResponse = typeof MessagePreviewResponse.Type;

export const MessageSendResponse = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  at: Schema.optionalKey(Schema.Number),
});
export type MessageSendResponse = typeof MessageSendResponse.Type;
