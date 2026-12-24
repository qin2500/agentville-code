// oxlint-disable effecttsgo/node-builtin-import -- Reads the workflow file.
import * as NodeFS from "node:fs";

import { fromYaml } from "@t3tools/shared/schemaYaml";
import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

const readWorkflow = Schema.decodeSync(
  fromYaml(
    Schema.Struct({
      jobs: Schema.Record(
        Schema.String,
        Schema.Struct({
          steps: Schema.Array(
            Schema.Struct({
              uses: Schema.optional(Schema.String),
              with: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
            }),
          ),
        }),
      ),
    }),
  ),
);

/** The paths under which a workflow's upload steps would publish a built app. */
const uploadedApps = (workflow: string) =>
  Object.values(readWorkflow(workflow).jobs)
    .flatMap((job) => job.steps)
    .filter((step) => step.uses?.includes("upload"))
    .flatMap((step) => String(step.with?.path ?? "").split("\n"))
    .filter((path) => /(^|\/)release(\/|$)|\.(exe|dmg|zip|AppImage)$/i.test(path.trim()));

describe("agentville.yml", () => {
  // The repository is public: anyone with a GitHub account can download what a job uploads.
  it("uploads no built app", () => {
    const file = new URL("../../.github/workflows/agentville.yml", import.meta.url);
    assert.deepEqual(uploadedApps(NodeFS.readFileSync(file, "utf8")), []);
  });

  it("would notice one", () => {
    const upload = (path: string) =>
      `jobs: { a: { steps: [{ uses: "actions/upload-artifact@v7", with: { path: ${JSON.stringify(path)} } }] } }`;
    for (const path of ["release/*.exe", "release", "apps/x/release/win-unpacked", "out/App.dmg"]) {
      assert.deepEqual(uploadedApps(upload(`logs\n${path}\n`)), [path]);
    }
    assert.deepEqual(uploadedApps(upload("test-results\nshots/*.png\n")), []);
  });
});
