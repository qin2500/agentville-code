import * as Schema from "effect/Schema";

export const ArtifactList = Schema.Struct({
  artifacts: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      project: Schema.String,
      url: Schema.String,
      updatedAt: Schema.Number,
      versions: Schema.Number,
      viewable: Schema.Boolean,
      viewUrl: Schema.NullOr(Schema.String),
      reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
});
export type Artifact = (typeof ArtifactList.Type)["artifacts"][number];

export function snapshotPath(item: Artifact) {
  const path = "/artifact-view/" + item.id + "/index.html";
  return item.viewable &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item.id) &&
    item.viewUrl === path
    ? path
    : null;
}

export function filterArtifacts(list: readonly Artifact[], query: string) {
  const text = query.trim().toLowerCase();
  return list
    .filter((item) => (item.title + "\n" + item.project).toLowerCase().includes(text))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
