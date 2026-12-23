import * as S from "effect/Schema";

export const SPEND_PATH = "spend";
const number = S.optional(S.NullOr(S.Number));
const text = S.optional(S.NullOr(S.String));
const totals = S.Struct({
  input: S.Number,
  output: S.Number,
  cacheRead: S.Number,
  cacheCreation: S.optional(S.Number),
  tokens: S.Number,
});
const windowEstimate = S.Struct({
  state: S.String,
  used: S.Number,
  at: number,
  resetsAt: number,
  basis: text,
  perHour: number,
  perHourRecent: number,
  perHourAvg: number,
  ratio: number,
  ratioFrom: text,
  average: S.optional(S.NullOr(S.Struct({ state: S.String, at: number, perHour: S.Number }))),
});
export const SpendReport = S.Struct({
  spend: S.Struct({
    minutes: S.Number,
    step: S.Number,
    catchingUp: S.Boolean,
    recent: S.Array(S.Number),
    series: S.Array(S.Struct({ t: S.Number, tokens: S.Number })),
    last60: totals,
    day: totals,
    week: totals,
    codex: totals,
    dayCodex: totals,
    weekCodex: totals,
  }),
  projection: S.NullOr(
    S.Struct({
      pending: S.optional(S.Boolean),
      error: text,
      at: number,
      fiveHour: S.optional(S.NullOr(windowEstimate)),
      weekly: S.optional(S.NullOr(windowEstimate)),
      binding: S.optional(S.NullOr(S.Struct({ window: S.String, state: S.String, at: number }))),
      next: S.optional(S.NullOr(S.Struct({ label: S.String, note: text }))),
    }),
  ),
  autoSwitch: S.Struct({
    enabled: S.Boolean,
    last: S.NullOr(
      S.Struct({
        at: S.Number,
        fromLabel: text,
        toLabel: text,
        to: text,
        why: S.String,
        note: text,
        error: text,
        restored: S.optional(S.Boolean),
        respawned: S.optional(S.Number),
      }),
    ),
    blocked: S.optional(S.NullOr(S.Struct({ why: text, reason: text, until: number }))),
  }),
});
export const UsagePause = S.Struct({
  enabled: S.Boolean,
  state: S.String,
  until: S.NullOr(S.Number),
  agents: S.Array(S.Unknown),
});
export const UsageAccounts = S.Struct({
  active: S.String,
  pool: S.Struct({ available: S.Boolean }),
  accounts: S.Array(
    S.Struct({
      id: S.String,
      label: S.String,
      orgKind: S.NullOr(S.String),
      lowPriority: S.Boolean,
      quarantine: S.Boolean,
      weeklyReserve: S.Number,
    }),
  ),
});
export const WorkNetwork = S.Struct({
  current: S.Struct({ id: S.NullOr(S.String), work: S.Boolean }),
});
export const VpnStatus = S.Struct({
  supported: S.Boolean,
  app: S.NullOr(S.String),
  enabled: S.Boolean,
  tunnel: S.String,
  setup: S.Struct({ state: S.String, error: text }),
  helper: S.Struct({ trusted: S.Boolean }),
  last: S.optional(S.NullOr(S.Struct({ ok: S.Boolean, action: S.String, detail: text }))),
});
