import * as S from "effect/Schema";

const side = S.Struct({
  provider: S.String,
  agentId: S.optional(S.NullOr(S.String)),
  name: S.optional(S.String),
});
const text = S.optional(S.NullOr(S.String));
export const Handoffs = S.Struct({
  handoffs: S.Array(
    S.Struct({
      id: S.String.check(S.isPattern(/^[0-9a-f]{16}$/)),
      state: S.String,
      from: side,
      to: side,
      note: text,
      notePath: text,
      noteUrl: text,
      error: text,
      warning: text,
      dismissed: S.optional(S.Boolean),
    }),
  ),
});
export function actions(state: string): readonly string[] {
  switch (state) {
    case "planned":
      return ["approve", "dismiss"];
    case "failed":
      return ["retry", "dismiss"];
    case "started":
    case "done":
      return ["undo"];
    default:
      return [];
  }
}
