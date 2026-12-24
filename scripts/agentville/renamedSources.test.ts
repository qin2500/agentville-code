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

/** GT's `context`, which nobody but a translator reads. */
const isTranslatorNote = (node: Node): boolean => {
  const name =
    node.type === "Property" ? node.key : node.type === "JSXAttribute" ? node.name : undefined;
  return isNode(name) && /^\$?context$/u.test(String(name.name ?? name.value));
};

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
    if (!isNode(value) || isTranslatorNote(value)) return;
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

/** Files that match `pattern`, without tests, the engine and the step's own phrase table. */
const filesWith = (pattern: string, ...paths: ReadonlyArray<string>): ReadonlyArray<string> =>
  NodeChildProcess.spawnSync(
    "git",
    [
      "grep",
      "--untracked",
      "-lE",
      pattern,
      "--",
      ...paths,
      ":!packages/agentville-engine",
      ":!*.test.ts",
      ":!*.test.tsx",
      ":!packages/shared/src/agentvilleBrand*.ts",
    ],
    { cwd: REPO, encoding: "utf8" },
  )
    .stdout.split("\n")
    .filter((file) => file !== "");

const RENAMED_SOURCES = [
  "apps/web/src/*.ts",
  "apps/web/src/*.tsx",
  "apps/desktop/src/*.ts",
  "packages/*/src/*.ts",
  "packages/*/src/*.tsx",
];

const shipped = filesWith("T3 Code|UPSTREAM_(PRODUCT|CLI)_NAME", ...RENAMED_SOURCES);

describe("the renaming step of the build", () => {
  it("keeps T3 Code's name wherever a text takes it from the constant", () => {
    const uses = shipped.filter((file) =>
      /UPSTREAM_(?:PRODUCT|CLI)_NAME/u.test(NodeFS.readFileSync(NodePath.join(REPO, file), "utf8")),
    );
    expect(uses.length).toBeGreaterThan(1);
    for (const file of uses) {
      const code = NodeFS.readFileSync(NodePath.join(REPO, file), "utf8");
      expect(upstreamLines(textsOf(file, rename(code, file))), file).not.toEqual([]);
    }
  });

  it("leaves no text that names our app where T3 Code is meant", () => {
    const wrong = shipped.flatMap((file) => {
      const code = NodeFS.readFileSync(NodePath.join(REPO, file), "utf8");
      const before = textsOf(file, code).flatMap((text) => text.split("\n"));
      const after = textsOf(file, rename(code, file)).flatMap((text) => text.split("\n"));
      return before.flatMap((line, index) => {
        const namesBoth = line.includes(Identity.AGENTVILLE_CODE_PRODUCT_NAME);
        // "…an older build or from T3 Code": the other app, without our name beside it.
        const namesOther = /\bor (?:from )?T3 Code\b/u.test(line);
        const lost = /\bT3 Code\b/u.test(line) && !/\bT3 Code\b/u.test(after[index] ?? "") ? 1 : 0;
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

/** Reports go nowhere yet (AGENTVILLE_CODE_REPORT_REPO is null), so nobody reads these. */
const REPORTS_ARE_OFF = [
  "apps/server/src/cli/feedback.ts",
  "apps/server/src/feedback/FeedbackReport.ts",
  "apps/server/src/mcp/toolkits/feedback/tools.ts",
  "apps/server/src/triage/triagePrompt.ts",
];

const INSTALLERS =
  /(?:\b(?:npx|pnpx|bunx|uvx|pipx|(?:pnpm|yarn|npm) (?:dlx|exec)|(?:npm|pnpm|yarn|bun) (?:i|x|install|add|update|upgrade)|(?:brew|winget|scoop|choco|flatpak|snap|dnf|apt|apt-get|cargo|pip3?) (?:re)?(?:install|upgrade|add)|(?:pacman|yay|paru) -S\w*|(?:docker|podman) (?:run|pull)|curl|wget|iwr|irm|Invoke-WebRequest))\b.*/gu;
/** `t3` on npm and t3.codes are T3 Code's, and nobody has published an `avcode`. */
const NOT_OURS =
  /(?<![\w/.-])(?:t3|t3code|avcode|agentville(?:-code)?)(?:@|(?=[\s`'"]|$))|\bt3\.codes\b/u;
const DOWNLOADS =
  /t3\.codes\/(?:install|download)|pingdotgg\/t3code\/(?:releases|archive)|npmjs\.(?:org|com)\/(?:package\/)?t3\b|(?:ghcr\.io|docker\.io|hub\.docker\.com\/r)\/(?:pingdotgg|t3)/u;

const ALLOWED: ReadonlyArray<string> = [
  // Stops T3 Code's own service, in a message that says so.
  `apps/desktop/src/backend/DesktopHomeOwner.ts: t3 service uninstall --base-dir "…"`,
  // The name another agent gives our MCP server.
  "docs/user/outside-agents.md: codex mcp add t3 --url https://<environment-address>/mcp",
  // Refuses while we publish nothing (npmRelease.test.ts).
  "apps/server/src/cloud/npmRelease.ts: https://registry.npmjs.org/t3/…",
];

interface Shown {
  readonly file: string;
  readonly line: string;
}

/** What a person can read: the sources as the build ships them, the catalogs and the guides. */
function shownTexts(): ReadonlyArray<Shown> {
  const read = (file: string) => NodeFS.readFileSync(NodePath.join(REPO, file), "utf8");
  const lines = (file: string, texts: ReadonlyArray<string>): ReadonlyArray<Shown> =>
    [...new Set(texts.flatMap((text) => text.split("\n")))].map((line) => ({ file, line }));
  const catalogText = (value: unknown): string =>
    typeof value === "string"
      ? value
      : typeof value === "object" && value !== null
        ? Object.values(value).map(catalogText).join("")
        : "";
  // Only these can break a rule below, and parsing every source would take minutes.
  const candidate = "t3|avcode|agentville";
  const catalogs = ["web", "desktop"].flatMap((app) =>
    NodeFS.readdirSync(NodePath.join(REPO, `apps/${app}/src/i18n/translations`)).map(
      (name) => `apps/${app}/src/i18n/translations/${name}`,
    ),
  );
  return [
    ...filesWith(candidate, ...RENAMED_SOURCES).flatMap((file) =>
      lines(file, textsOf(file, rename(read(file), file))),
    ),
    // The build doesn't rename the server.
    ...filesWith(candidate, "apps/server/src/*.ts").flatMap((file) =>
      lines(file, textsOf(file, read(file))),
    ),
    ...catalogs.flatMap((file) => {
      const brand = file.endsWith("/en.json") ? Brand.brandCopy : Brand.brandTranslatedText;
      const catalog = JSON.parse(read(file)) as Record<string, unknown>;
      return lines(
        file,
        Object.values(catalog).map((value) => catalogText(Brand.brandMessageValue(value, brand))),
      );
    }),
    ...["README.md", ...filesWith(candidate, "docs/user/*.md")].flatMap((file) =>
      lines(file, [read(file)]),
    ),
  ].filter(({ file }) => !REPORTS_ARE_OFF.includes(file));
}

describe("what a person can read", () => {
  const texts = shownTexts();
  const wrong = (test: (line: string) => boolean) =>
    texts
      .filter(({ line }) => test(line))
      .map(({ file, line }) => `${file}: ${line.trim()}`)
      .filter((found) => !ALLOWED.includes(found));
  /** "T3 Code's `~/.t3`", said beside our own name, is about T3 Code. */
  const comparesBoth = (line: string) =>
    /\bT3 Code\b/u.test(line) && /agentville[- ]code/iu.test(line);

  it("tells nobody to run T3 Code's command or to look in its folder", () => {
    expect(
      wrong(
        (line) =>
          !comparesBoth(line) &&
          (line.includes("~/.t3") ||
            Brand.AGENTVILLE_CLI_BRAND_RULES.some((rule) => line.search(rule.find) !== -1)),
      ),
      "Our command is avcode and our folder ~/.agentville-code.",
    ).toEqual([]);
  });

  it("tells nobody to fetch a package or a download that isn't ours", () => {
    expect(
      wrong(
        (line) =>
          DOWNLOADS.test(line) ||
          [...line.matchAll(INSTALLERS)].some(([command]) => NOT_OURS.test(command)),
      ),
      "Name the installed command instead: T3 Code owns `t3` on npm, and we publish nothing.",
    ).toEqual([]);
  });
});
