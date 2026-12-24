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
      /** Why a planned one has not begun: "approval", or null when it is about to. */
      awaiting: text,
      /** The time its provider ran out, shared by all the agents that this stopped. */
      episode: text,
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
export const waitsForAnswer = (h: (typeof Handoffs.Type.handoffs)[number]) =>
  h.state === "planned" && Boolean(h.awaiting) && !h.dismissed;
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
