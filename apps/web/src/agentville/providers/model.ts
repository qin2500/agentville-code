import * as S from "effect/Schema";

const target = S.Literals(["claude", "gemini"]);
const account = S.Struct({
  id: S.String,
  label: S.NullOr(S.String),
  signedIn: S.optional(S.Boolean),
  active: S.optional(S.Boolean),
});
const group = S.Struct({
  adding: S.optional(S.Boolean),
  accounts: S.Array(account),
  error: S.optional(S.String),
});
export const Accounts = S.Struct({
  byProvider: S.Struct({ claude: group, gemini: S.optional(group) }),
});
export const Providers = S.Struct({
  defaultProvider: target,
  providerOrder: S.Array(target),
  handoff: S.Struct({ mode: S.Literals(["off", "ask", "auto"]), minWaitMs: S.Number }),
  agentStarts: S.Struct({ enabled: S.Boolean, perHour: S.Number, maxDepth: S.Number }),
  providers: S.Array(
    S.Struct({
      id: S.String,
      label: S.String,
      available: S.Boolean,
      why: S.String,
      exhausted: S.NullOr(S.Struct({ until: S.NullOr(S.Number) })),
    }),
  ),
});
export function pinDefault(order: readonly string[], id: string) {
  return { defaultProvider: id, providerOrder: [id, ...order.filter((item) => item !== id)] };
}
/** Settings or a handoff's record as they are now. An `error` in a record is its story, not a refusal. */
export const Changed = S.Struct({});
/** A step of a sign-in. An `error` here: it has begun, but no terminal could be opened for it. */
export const AddResult = S.Struct({
  opened: S.optional(S.Boolean),
  error: S.optional(S.NullOr(S.String)),
});
