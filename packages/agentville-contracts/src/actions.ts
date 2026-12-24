import * as Schema from "effect/Schema";

const choices = {
  models: Schema.Array(Schema.String),
  efforts: Schema.Array(Schema.String),
  modes: Schema.Array(Schema.String),
  promptMax: Schema.Number,
  nameMax: Schema.Number,
};

export const LaunchOptions = Schema.Struct({
  ...choices,
  projects: Schema.Array(Schema.Struct({ dir: Schema.String, name: Schema.String })),
  defaultProvider: Schema.String,
  providers: Schema.Record(
    Schema.String,
    Schema.Struct({
      ...choices,
      label: Schema.String,
      available: Schema.Boolean,
      why: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type LaunchOptions = typeof LaunchOptions.Type;

export const ActionPreview = Schema.Struct({
  command: Schema.String,
  cwd: Schema.String,
  confirm: Schema.String,
  provider: Schema.String,
  blocked: Schema.String,
});
export type ActionPreview = typeof ActionPreview.Type;

export const FolderChoice = Schema.Union([
  Schema.Struct({ path: Schema.String }),
  Schema.Struct({ canceled: Schema.Literal(true) }),
]);
export const ActionSuccess = Schema.Struct({
  ok: Schema.Literal(true),
  /** `act/run` only: the job it started, copied or stopped, and its name. */
  jobId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type ActionSuccess = typeof ActionSuccess.Type;
