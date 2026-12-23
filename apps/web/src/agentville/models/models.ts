import { createEngineClient } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { engineFetch } from "../engineFetch";

const optionalText = S.NullOr(S.String);
export const Models = S.Struct({
  serverTime: S.Number,
  profile: S.String,
  catchingUp: S.Boolean,
  models: S.Array(
    S.Struct({
      key: S.String,
      label: S.String,
      agents: S.Number,
      live: S.Number,
      hour: S.Number,
      day: S.Number,
      share: S.Number,
    }),
  ),
  agents: S.Array(
    S.Struct({
      id: S.String,
      card: optionalText,
      route: S.String,
      provider: optionalText,
      now: S.NullOr(S.Struct({ id: S.String, label: S.String, at: S.Number })),
      configured: S.NullOr(
        S.Struct({
          label: S.String,
          raw: S.String,
          via: optionalText,
          alias: optionalText,
          id: optionalText,
          effort: optionalText,
          source: S.String,
        }),
      ),
      context: S.NullOr(S.Struct({ used: S.Number, window: S.NullOr(S.Number) })),
      tokens: S.Struct({ hour: S.Number, day: S.Number }),
      history: S.Array(S.Struct({ fromLabel: S.String, toLabel: S.String, at: S.Number })),
      flags: S.Array(S.String),
    }),
  ),
});

export const client = createEngineClient({
  baseUrl: "/api/agentville",
  fetch: (path, init) => engineFetch(String(path), init),
});
