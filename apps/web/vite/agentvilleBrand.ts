// oxlint-disable effecttsgo/node-builtin-import -- Build plugins run outside the Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseSync, type Plugin } from "vite-plus";
import { Rolldown } from "vite-plus/pack";

import {
  AGENTVILLE_BRAND_CANDIDATE,
  AGENTVILLE_BRAND_KEPT_LITERALS,
  brandCopy,
  brandText,
} from "../../../packages/shared/src/agentvilleBrand.ts";
import {
  brandCatalog,
  brandedCatalogAliases,
  type GtCatalog,
} from "../../../packages/shared/src/agentvilleBrandCatalog.ts";

// GT keys a translation by the hash of its English source. Copy is swapped after GT's compiler
// (order "pre") hashes it, so compiled messages keep upstream keys; messages the app hashes as it
// renders (plain `msg()`, dev, desktop) find their translation under an alias key added to each
// catalog from en.json. Phrase table: packages/shared/src/agentvilleBrand.ts.

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../..");
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(?:test|spec|browser\.test)\.[cm]?[jt]sx?$/;
const CATALOG_FILE = /[\\/]i18n[\\/]translations[\\/][A-Za-z]+(?:-[A-Za-z]+)?\.json$/;
const RAW_HTML = /\.html\?raw$/;
/** The phrase table names the upstream phrases it matches; bundling it must not rewrite them. */
const BRAND_TABLE = /[\\/]agentvilleBrand(?:Catalog)?\.ts$/;

/** Node fields that hold a module specifier, a property name or an import attribute, never copy. */
const SKIPPED_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  ImportDeclaration: new Set(["source", "attributes"]),
  ExportNamedDeclaration: new Set(["source", "attributes"]),
  ExportAllDeclaration: new Set(["source", "exported", "attributes"]),
  ImportExpression: new Set(["source", "options"]),
  ImportSpecifier: new Set(["imported"]),
  ExportSpecifier: new Set(["local", "exported"]),
  TSImportType: new Set(["argument", "source"]),
  TSExternalModuleReference: new Set(["expression"]),
  TSModuleDeclaration: new Set(["id"]),
};
const KEYED_NODES = new Set([
  "Property",
  "MethodDefinition",
  "PropertyDefinition",
  "AccessorProperty",
  "TSPropertySignature",
  "TSMethodSignature",
  "TSEnumMember",
]);

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [field: string]: unknown;
}

function isNode(value: unknown): value is Node {
  return value !== null && typeof value === "object" && typeof (value as Node).type === "string";
}

function stripQuery(id: string): string {
  const query = id.indexOf("?");
  return query === -1 ? id : id.slice(0, query);
}

function isOwnFile(file: string): boolean {
  const normalized = NodePath.resolve(file);
  return (
    normalized.startsWith(REPO_ROOT + NodePath.sep) &&
    !normalized.includes(`${NodePath.sep}node_modules${NodePath.sep}`)
  );
}

const TRANSLATOR_NOTES = new Set(["context", "$context"]);

/** The static name of an object property or a JSX attribute. */
function propertyName(node: Node): string | undefined {
  const name =
    node.type === "Property" ? node.key : node.type === "JSXAttribute" ? node.name : null;
  if (!isNode(name)) return undefined;
  if (name.type === "Identifier" || name.type === "JSXIdentifier") return name.name as string;
  return name.type === "Literal" && typeof name.value === "string" ? name.value : undefined;
}

function isSkippedChild(parent: Node, field: string, child: unknown): boolean {
  if (SKIPPED_FIELDS[parent.type]?.has(field)) return true;
  if (field === "key" && KEYED_NODES.has(parent.type)) return true;
  // A GT `context` is a note for translators that is hashed with its message, never shown.
  if (field === "value" && TRANSLATOR_NOTES.has(propertyName(parent) ?? "")) return true;
  // obj["T3 Code"] reads a property; require("...") names a module.
  if (parent.type === "MemberExpression" && field === "property") return true;
  if (
    parent.type === "CallExpression" &&
    field === "arguments" &&
    isNode(parent.callee) &&
    parent.callee.type === "Identifier" &&
    parent.callee.name === "require"
  ) {
    return true;
  }
  // "use client" and other directives.
  return (
    parent.type === "ExpressionStatement" &&
    field === "expression" &&
    typeof parent.directive === "string" &&
    isNode(child)
  );
}

const SCHEMA_LITERAL_CALLEES = new Set(["Literal", "Literals"]);

function calleeName(node: Node): string | undefined {
  const callee = node.callee;
  if (!isNode(callee)) return undefined;
  if (callee.type === "Identifier") return callee.name as string;
  if (callee.type === "MemberExpression" && isNode(callee.property)) {
    return callee.property.name as string | undefined;
  }
  return undefined;
}

/**
 * Strings this module uses as names: quoted property keys, `Schema.Literal(s)` values and literal
 * types. Copy that equals one of them is left as written, so lookups and wire values still match.
 */
function moduleNames(program: Node): ReadonlySet<string> {
  const names = new Set<string>();
  const collect = (node: unknown): void => {
    if (isNode(node) && node.type === "Literal" && typeof node.value === "string") {
      names.add(node.value);
    } else if (isNode(node) && node.type === "ArrayExpression") {
      for (const element of node.elements as unknown[]) collect(element);
    }
  };
  const walk = (node: Node): void => {
    if (KEYED_NODES.has(node.type)) collect(node.key);
    if (node.type === "TSLiteralType") collect(node.literal);
    if (node.type === "CallExpression" && SCHEMA_LITERAL_CALLEES.has(calleeName(node) ?? "")) {
      for (const argument of node.arguments as unknown[]) collect(argument);
    }
    for (const [field, child] of Object.entries(node)) {
      if (field === "type") continue;
      const children: unknown[] = Array.isArray(child) ? child : [child];
      for (const item of children) if (isNode(item)) walk(item);
    }
  };
  walk(program);
  return names;
}

/** JSX attribute strings have no escapes, so their text is rewritten as written. */
const JSX_ATTRIBUTE_VALUES = new WeakSet<Node>();

/** Calls `visit` on each string literal, template text and JSX text that can be copy. */
function forEachText(node: Node, visit: (node: Node, cooked: string) => void): void {
  if (node.type === "Literal") {
    if (typeof node.value === "string") visit(node, node.value);
    return;
  }
  if (node.type === "TemplateElement") {
    const value = node.value as { readonly cooked?: string | null; readonly raw: string };
    visit(node, value.cooked ?? value.raw);
    return;
  }
  if (node.type === "JSXText") {
    visit(node, node.value as string);
    return;
  }
  if (node.type === "JSXAttribute" && isNode(node.value)) JSX_ATTRIBUTE_VALUES.add(node.value);
  for (const [field, child] of Object.entries(node)) {
    if (field === "type" || field === "start" || field === "end") continue;
    if (Array.isArray(child)) {
      for (const item of child) {
        if (isNode(item) && !isSkippedChild(node, field, item)) forEachText(item, visit);
      }
    } else if (isNode(child) && !isSkippedChild(node, field, child)) {
      forEachText(child, visit);
    }
  }
}

/** The extent of a text node's characters in the source, without quotes or template delimiters. */
function textRange(code: string, node: Node): readonly [number, number] {
  if (node.type === "Literal") return [node.start + 1, node.end - 1];
  if (node.type === "TemplateElement") {
    // ESTree spans differ by parser; trim the delimiters when they are included.
    let start = node.start;
    let end = node.end;
    if (code[start] === "`" || code[start] === "}") start += 1;
    if (code[end - 1] === "`") end -= 1;
    else if (code.endsWith("${", end)) end -= 2;
    return [start, end];
  }
  return [node.start, node.end];
}

export interface SourceMapJson {
  readonly version: number;
  readonly sources: string[];
  readonly sourcesContent?: string[];
  readonly names: string[];
  readonly mappings: string;
}

export interface BrandedSource {
  readonly code: string;
  readonly map: SourceMapJson;
}

/**
 * Swaps product names in the copy of a JS, TS, JSX or TSX module: string literals, template text and
 * JSX text. Identifiers, module specifiers, property names and regular expressions are left alone.
 * Returns undefined when nothing changes or the module does not parse.
 */
export function brandSource(code: string, filename: string): BrandedSource | undefined {
  if (!AGENTVILLE_BRAND_CANDIDATE.test(code)) return undefined;
  const parsed = parseSync(stripQuery(filename), code);
  if (parsed.errors.length > 0) return undefined;
  const program = parsed.program as unknown as Node;
  const names = moduleNames(program);
  const output = new Rolldown.RolldownMagicString(code);
  let changed = false;
  forEachText(program, (node, cooked) => {
    if (AGENTVILLE_BRAND_KEPT_LITERALS.has(cooked) || names.has(cooked)) return;
    const brand = node.type === "JSXText" ? brandCopy : brandText;
    const brandedCooked = brand(cooked);
    if (brandedCooked === cooked) return;
    const [start, end] = textRange(code, node);
    const written = code.slice(start, end);
    if (node.type === "Literal" && written.includes("\\") && !JSX_ATTRIBUTE_VALUES.has(node)) {
      // Escapes can hide a phrase from the written text (`\nT3 threads`): brand the value instead.
      output.overwrite(node.start, node.end, JSON.stringify(brandedCooked));
      changed = true;
      return;
    }
    const branded = brand(written);
    if (branded === written) return;
    output.overwrite(start, end, branded);
    changed = true;
  });
  if (!changed) return undefined;
  return {
    code: output.toString(),
    // The map's fields are getters, which Vite's dev server drops when it copies the object.
    map: JSON.parse(
      output.generateMap({ hires: true, source: filename, includeContent: true }).toString(),
    ) as SourceMapJson,
  };
}

/** Brands an HTML page line by line, so an attribution on one line keeps only that line as written. */
export function brandMarkup(html: string): string {
  return html.split("\n").map(brandText).join("\n");
}

/** Brands a translated catalog's JSON text, given the `en.json` beside it. */
export function brandCatalogJson(json: string, englishJson: string): string {
  const { aliases } = brandedCatalogAliases(JSON.parse(englishJson) as GtCatalog);
  return JSON.stringify(brandCatalog(JSON.parse(json) as GtCatalog, aliases));
}

function transformModule(code: string, id: string): { code: string; map?: unknown } | null {
  const file = stripQuery(id);
  if (!isOwnFile(file)) return null;
  if (RAW_HTML.test(id)) {
    const branded = brandMarkup(code);
    return branded === code ? null : { code: branded };
  }
  if (!SOURCE_FILE.test(file) || TEST_FILE.test(file) || BRAND_TABLE.test(file)) return null;
  return brandSource(code, file) ?? null;
}

function transformCatalog(
  code: string,
  id: string,
  watch: (file: string) => void,
): { code: string; map: null } | null {
  const file = stripQuery(id);
  if (!CATALOG_FILE.test(file) || !isOwnFile(file)) return null;
  const englishFile = NodePath.join(NodePath.dirname(file), "en.json");
  if (!NodeFS.existsSync(englishFile)) return null;
  watch(englishFile);
  // JSON has no source map to keep.
  return { code: brandCatalogJson(code, NodeFS.readFileSync(englishFile, "utf8")), map: null };
}

/**
 * The web app's brand plugins. Tests render upstream copy, so the swap stays off under Vitest.
 * The catalog plugin runs before Vite turns JSON into a module.
 */
export function agentvilleBrandPlugin(): Plugin[] {
  const apply = (_config: unknown, env: { readonly mode: string }) =>
    env.mode !== "test" && process.env.VITEST === undefined;
  return [
    {
      name: "agentville:brand-catalogs",
      enforce: "pre",
      apply,
      transform(code, id) {
        return transformCatalog(code, id, (file) => this.addWatchFile(file));
      },
    },
    {
      name: "agentville:brand-source",
      apply,
      transform(code, id) {
        return transformModule(code, id) as ReturnType<Extract<Plugin["transform"], Function>>;
      },
      transformIndexHtml: {
        order: "post",
        handler: brandMarkup,
      },
    },
  ];
}

/** The same swaps for a `vp pack` (Rolldown) build, such as the desktop main process. */
export function agentvilleBrandRolldownPlugins(): Rolldown.Plugin[] {
  return [
    {
      name: "agentville:brand-catalogs",
      transform: {
        order: "pre",
        handler(code, id) {
          return transformCatalog(code, id, (file) => this.addWatchFile(file));
        },
      },
    },
    {
      name: "agentville:brand-source",
      transform(code, id) {
        return transformModule(code, id) as Rolldown.TransformResult;
      },
    },
  ];
}

/** Adds the brand plugins to each of a `vp pack` config list's builds. */
export function withAgentvilleBrand<Config extends { readonly plugins?: unknown }>(
  configs: ReadonlyArray<Config>,
): Config[] {
  return configs.map((config) => ({
    ...config,
    plugins: [
      ...(Array.isArray(config.plugins) ? config.plugins : config.plugins ? [config.plugins] : []),
      ...agentvilleBrandRolldownPlugins(),
    ],
  }));
}
