// oxlint-disable effecttsgo/node-builtin-import -- reads the checked-in GT catalogs
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseSync } from "vite-plus";
import { describe, expect, it } from "vite-plus/test";

import {
  agentvilleBrandRolldownPlugins,
  brandCatalogJson,
  brandMarkup,
  brandSource,
} from "../../apps/web/vite/agentvilleBrand.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");

function brand(code: string, filename = "Example.tsx"): string {
  return brandSource(code, filename)?.code ?? code;
}

describe("brandSource", () => {
  it("brands string literals, template text and JSX", () => {
    const code = [
      'const title = "Enjoying T3 Code?";',
      "const quoted = 'Start a T3 thread';",
      "const label = gt`Update T3 Code to ${{ version }} on ${{ host }}, then restart T3 Code.`;",
      "const plain = msg`Sign in to T3 Connect`;",
      'const view = <T aria-label="T3 Code home">Start T3 Code there first.</T>;',
      'const badge = <span title="T3">T3</span>;',
    ].join("\n");
    expect(brand(code)).toBe(
      [
        'const title = "Enjoying Agentville Code?";',
        "const quoted = 'Start an Agentville Code thread';",
        "const label = gt`Update Agentville Code to ${{ version }} on ${{ host }}, then restart Agentville Code.`;",
        "const plain = msg`Sign in to Connect`;",
        'const view = <T aria-label="Agentville Code home">Start Agentville Code there first.</T>;',
        'const badge = <span title="Agentville Code">Agentville Code</span>;',
      ].join("\n"),
    );
  });

  it("names the CLI in commands and code elements, and keeps t3 where it is a value", () => {
    const code = [
      'import { x } from "@t3tools/shared/x";',
      "const hint = gt`Run \\`t3 connect link\\` on the host.`;",
      "const row = <T>Use <code>t3</code> from any terminal.</T>;",
      'const own = agent.owner === "t3";',
      "const script = 'command -v t3';",
    ].join("\n");
    expect(brand(code)).toBe(
      [
        'import { x } from "@t3tools/shared/x";',
        "const hint = gt`Run \\`avcode connect link\\` on the host.`;",
        "const row = <T>Use <code>avcode</code> from any terminal.</T>;",
        'const own = agent.owner === "t3";',
        "const script = 'command -v t3';",
      ].join("\n"),
    );
  });

  it("brands TypeScript before its types are stripped", () => {
    const code = 'const message: string = ("T3 Code is shutting down." as string)!;';
    expect(brand(code, "Broker.ts")).toBe(
      'const message: string = ("Agentville Code is shutting down." as string)!;',
    );
  });

  it("brands compiled output, keeping GT's precomputed hash", () => {
    // What GT's compiler leaves for t`Restart T3 Code`: the hash of the upstream text.
    const code = 't({ $_hash: "0123456789abcdef", $_tree: "Restart T3 Code" });';
    expect(brand(code, "Example.js")).toBe(
      't({ $_hash: "0123456789abcdef", $_tree: "Restart Agentville Code" });',
    );
  });

  it("leaves identifiers, module specifiers, property names, URLs and paths alone", () => {
    const code = [
      'import { T3Wordmark } from "./T3 Code/Wordmark";',
      'export * from "./T3 Code/all";',
      'const lazy = import("./T3 Code/lazy");',
      'const legacy = require("./T3 Code/legacy");',
      "const T3Code = 1;",
      'const keyed = { "T3 Code": 1, ["T3 Code"]: 2 };',
      'const read = keyed["T3 Code"];',
      "const pattern = /T3 Code/;",
      'const env = process.env.T3CODE_HOME ?? "T3CODE_HOME";',
      'const url = "https://t3.codes/download";',
      'const scheme = "t3code://open";',
      'const pkg = "@t3tools/shared";',
      'const profiles = ["T3 Code (Alpha)", "T3 Code (Dev)"];',
      'const marker = "[!T3-INSIGHT-";',
    ].join("\n");
    const result = brand(code, "Example.ts");
    expect(result).toBe(code);
  });

  it("leaves GT translator notes alone, since they are hashed with their message", () => {
    const code = [
      'const a = gt({ context: "noun, the T3 Code server" })`server`;',
      'const b = <T context="adds an MCP server to T3 Code">Add</T>;',
      'const c = { $context: "a T3 Code server" };',
    ].join("\n");
    expect(brandSource(code, "Example.tsx")).toBeUndefined();
  });

  it("leaves strings this module uses as names, so lookups and schemas still match", () => {
    const code = [
      'const Action = Schema.Literals(["read linked T3 Chat account", "list hosts"]);',
      'type Label = "T3 Code server";',
      'const timeouts = { "read linked T3 Chat account": msg("T3 Chat timed out.") };',
      'fail("read linked T3 Chat account");',
      'const label: Label = "T3 Code server";',
    ].join("\n");
    expect(brand(code, "Example.ts")).toBe(code.replace('msg("T3 Chat', 'msg("t3.chat'));
  });

  it("brands a string whose escapes split the phrase from what comes before it", () => {
    expect(brand('labels.get("Create\\nCreated\\nT3 threads");', "Example.ts")).toBe(
      'labels.get("Create\\nCreated\\nAgentville Code threads");',
    );
    // JSX attribute strings have no escapes: a backslash there is text and stays as written.
    expect(brand('<Row title="C:\\ T3 Code" />;', "Example.tsx")).toBe(
      '<Row title="C:\\ Agentville Code" />;',
    );
  });

  it("leaves directives alone and brands other expression statements", () => {
    expect(brandSource('"use T3 Code";\nfoo();', "Example.ts")).toBeUndefined();
    expect(
      brand('"use strict";\nnotify("T3 Code updated");\nlabel = "T3 Code";', "Example.ts"),
    ).toBe('"use strict";\nnotify("Agentville Code updated");\nlabel = "Agentville Code";');
  });

  it("returns undefined when nothing changes", () => {
    expect(brandSource('const a = "T3CODE_HOME";', "Example.ts")).toBeUndefined();
    expect(brandSource("const a = 1;", "Example.ts")).toBeUndefined();
  });

  it("emits code that parses and a source map", () => {
    const result = brandSource('const a = `${x}\n  T3 Code\n`;\nfoo("T3 Code");', "Example.ts");
    expect(result).toBeDefined();
    expect(parseSync("Example.ts", result!.code).errors).toEqual([]);
    // A plain object: Vite's dev server copies the map, which drops getters.
    expect(Object.keys(result!.map)).toEqual(
      expect.arrayContaining(["version", "sources", "mappings"]),
    );
  });
});

describe("the Rolldown plugins", () => {
  const [catalogs, source] = agentvilleBrandRolldownPlugins();
  const call = (plugin: typeof source, code: string, id: string) => {
    const hook = plugin!.transform as
      | ((code: string, id: string) => unknown)
      | { handler: (this: unknown, code: string, id: string) => unknown };
    return typeof hook === "function"
      ? hook.call({}, code, id)
      : hook.handler.call({ addWatchFile() {} }, code, id);
  };

  it("brands the repository's own modules, not dependencies or tests", () => {
    const code = 'export const a = "T3 Code";';
    const own = NodePath.join(REPO_ROOT, "apps/desktop/src/Example.ts");
    expect(call(source, code, own)).toMatchObject({ code: 'export const a = "Agentville Code";' });
    expect(
      call(source, code, NodePath.join(REPO_ROOT, "node_modules/some-dependency/index.js")),
    ).toBeNull();
    expect(
      call(source, code, NodePath.join(REPO_ROOT, "apps/desktop/src/Example.test.ts")),
    ).toBeNull();
    expect(call(source, code, "/elsewhere/Example.ts")).toBeNull();
  });

  it("brands raw HTML templates as text", () => {
    const id = NodePath.join(REPO_ROOT, "apps/desktop/src/permissions/helper.html?raw");
    expect(call(source, "<p>Allow T3 Code</p>", id)).toEqual({
      code: "<p>Allow Agentville Code</p>",
    });
  });

  it("brands translated catalogs and the English one bundled beside them", () => {
    const directory = NodePath.join(REPO_ROOT, "apps/desktop/src/i18n/translations");
    const german = NodeFS.readFileSync(NodePath.join(directory, "de.json"), "utf8");
    const result = call(catalogs, german, NodePath.join(directory, "de.json")) as { code: string };
    expect(result.code).not.toMatch(/T3 Code/);
    expect(Object.keys(JSON.parse(result.code)).length).toBeGreaterThan(
      Object.keys(JSON.parse(german)).length,
    );
    const english = NodeFS.readFileSync(NodePath.join(directory, "en.json"), "utf8");
    const brandedEnglish = call(catalogs, english, NodePath.join(directory, "en.json")) as {
      code: string;
    };
    expect(brandedEnglish.code).not.toMatch(/T3 Code/);
    expect(call(catalogs, german, "/elsewhere/i18n/translations/de.json")).toBeNull();
  });
});

describe("brandMarkup", () => {
  it("brands each line, keeping an attribution line as written", () => {
    const html = [
      "<title>T3 Code (Dev)</title>",
      '<img alt="T3 Code" src="/apple-touch-icon.png" />',
      "<p>Based on the T3 Code source code. Not affiliated with T3 Tools, Inc.</p>",
    ].join("\n");
    expect(brandMarkup(html)).toBe(
      [
        "<title>Agentville Code (Dev)</title>",
        '<img alt="Agentville Code" src="/apple-touch-icon.png" />',
        "<p>Based on the T3 Code source code. Not affiliated with T3 Tools, Inc.</p>",
      ].join("\n"),
    );
  });
});

describe("brandCatalogJson", () => {
  it("keeps every upstream key", () => {
    const directory = NodePath.join(REPO_ROOT, "apps/web/src/i18n/translations");
    const english = NodeFS.readFileSync(NodePath.join(directory, "en.json"), "utf8");
    const french = NodeFS.readFileSync(NodePath.join(directory, "fr.json"), "utf8");
    const branded = JSON.parse(brandCatalogJson(french, english)) as Record<string, unknown>;
    for (const key of Object.keys(JSON.parse(french))) expect(branded).toHaveProperty([key]);
  });
});
