// oxlint-disable effecttsgo/node-builtin-import -- reads the checkout's files and bundles one of them.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as Brand from "@t3tools/shared/agentvilleBrand";
import * as Identity from "@t3tools/shared/agentvilleCodeIdentity";
import { describe, expect, it } from "@effect/vitest";
import { parseSync } from "vite-plus";
import { Rolldown } from "vite-plus/pack";

import { agentvilleBrandRolldownPlugins } from "../../apps/web/vite/agentvilleBrand.ts";

// The build renames "T3 Code" to our name in every text of the shipped sources, and no other test
// runs that step. A text that means T3 Code itself has to take its name from UPSTREAM_PRODUCT_NAME.

const REPO = NodePath.join(import.meta.dirname, "../..");
const NAMES: Readonly<Record<string, unknown>> = { ...Identity, ...Brand };

interface Node {
  readonly type: string;
  readonly [field: string]: unknown;
}
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

/** Every string and template of a module, with our names' constants written out. */
function textsOf(file: string, code: string): ReadonlyArray<string> {
  const texts: string[] = [];
  const written = (node: Node): string => {
    const name = node.type === "Identifier" ? NAMES[node.name as string] : undefined;
    if (typeof name === "string") return name;
    // gt's `${{ upstream: UPSTREAM_PRODUCT_NAME }}`.
    const property = node.type === "ObjectExpression" ? (node.properties as Node[])[0] : undefined;
    return isNode(property?.value) ? written(property.value) : "…";
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isNode(value)) return;
    if (value.type === "Literal" && typeof value.value === "string") texts.push(value.value);
    if (value.type === "JSXText") texts.push(value.value as string);
    if (value.type === "TemplateLiteral") {
      const expressions = value.expressions as Node[];
      texts.push(
        (value.quasis as Node[])
          .map((quasi, index) => {
            const { cooked, raw } = quasi.value as { cooked?: string | null; raw: string };
            const next = expressions[index];
            return (cooked ?? raw) + (next === undefined ? "" : written(next));
          })
          .join(""),
      );
    }
    Object.values(value).forEach(visit);
  };
  const parsed = parseSync(file, code);
  expect(parsed.errors, file).toEqual([]);
  visit(parsed.program);
  return texts;
}

const rename = (code: string, file: string): string => {
  const hook = agentvilleBrandRolldownPlugins()[1]!.transform as unknown as (
    code: string,
    id: string,
  ) => { readonly code: string } | null;
  return hook.call({}, code, NodePath.join(REPO, file))?.code ?? code;
};

/** The lines of a text that name T3 Code: a script's messages are judged one by one. */
const upstreamLines = (texts: ReadonlyArray<string>) =>
  texts.flatMap((text) => text.split("\n")).filter((line) => /\bT3 Code\b/u.test(line));

const shipped = NodeChildProcess.spawnSync(
  "git",
  [
    "grep",
    "--untracked",
    "-lE",
    "T3 Code|UPSTREAM_(PRODUCT|CLI)_NAME",
    "--",
    "apps/web/src/*.ts",
    "apps/web/src/*.tsx",
    "apps/desktop/src/*.ts",
    "packages/*/src/*.ts",
    "packages/*/src/*.tsx",
    ":!packages/agentville-engine",
    ":!*.test.ts",
    ":!*.test.tsx",
    // The phrase table itself, which the step leaves alone.
    ":!packages/shared/src/agentvilleBrand*.ts",
  ],
  { cwd: REPO, encoding: "utf8" },
).stdout.split("\n");

describe("the renaming step of the build", () => {
  it("keeps T3 Code's name wherever a text takes it from the constant", () => {
    const uses = shipped.filter((file) =>
      file === ""
        ? false
        : /UPSTREAM_(?:PRODUCT|CLI)_NAME/u.test(
            NodeFS.readFileSync(NodePath.join(REPO, file), "utf8"),
          ),
    );
    expect(uses.length).toBeGreaterThan(1);
    for (const file of uses) {
      const code = NodeFS.readFileSync(NodePath.join(REPO, file), "utf8");
      expect(upstreamLines(textsOf(file, rename(code, file))), file).not.toEqual([]);
    }
  });

  it("leaves no text that names our app where T3 Code is meant", () => {
    const wrong = shipped
      .filter((file) => file !== "")
      .flatMap((file) => {
        const code = NodeFS.readFileSync(NodePath.join(REPO, file), "utf8");
        const before = textsOf(file, code).flatMap((text) => text.split("\n"));
        const after = textsOf(file, rename(code, file)).flatMap((text) => text.split("\n"));
        return before.flatMap((line, index) => {
          const namesBoth = line.includes(Identity.AGENTVILLE_CODE_PRODUCT_NAME);
          // "…an older build or from T3 Code": the other app, without our name beside it.
          const namesOther = /\bor (?:from )?T3 Code\b/u.test(line);
          const lost =
            /\bT3 Code\b/u.test(line) && !/\bT3 Code\b/u.test(after[index] ?? "") ? 1 : 0;
          return (namesBoth || namesOther) && lost ? [`${file}: ${after[index]}`] : [];
        });
      });
    expect(wrong, "Write T3 Code's name there as ${UPSTREAM_PRODUCT_NAME}.").toEqual([]);
  });

  it("names the right app in the launcher that the desktop app sends to a host", async () => {
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentville-renamed-"));
    try {
      const bundle = await Rolldown.rolldown({
        input: NodePath.join(REPO, "packages/ssh/src/tunnel.ts"),
        platform: "node",
        plugins: agentvilleBrandRolldownPlugins(),
      });
      await bundle.write({ dir: directory, entryFileNames: "tunnel.mjs", format: "esm" });
      await bundle.close();
      const { buildRemoteLaunchScript } = (await import(
        NodeURL.pathToFileURL(NodePath.join(directory, "tunnel.mjs")).href
      )) as { buildRemoteLaunchScript: (input: object) => string };
      const script = buildRemoteLaunchScript({ archiveVersion: "1.2.3" });
      expect(script).toContain("An older Agentville Code build or T3 Code is running here");
      expect(script).toContain("threads that T3 Code has here stay in T3 Code.");
      expect(script).toContain("If it is from an older build or from T3 Code, stop it first.");
      expect(script).toContain("An Agentville Code server or boot service holds");
    } finally {
      NodeFS.rmSync(directory, { recursive: true, force: true });
    }
  });
});
