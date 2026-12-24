// oxlint-disable effecttsgo/node-builtin-import -- reads the checked-in GT catalogs
import * as NodeFS from "node:fs";
import { initializeGT, m, msg, setLocale } from "gt-i18n";
import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  AGENTVILLE_BRAND_RULES,
  AGENTVILLE_BRAND_TRANSLATION_RULES,
  AGENTVILLE_CLI_BRAND_RULES,
  brandCopy,
  brandMessageValue,
  brandText,
  brandTranslatedText,
} from "./agentvilleBrand.ts";
import { brandCatalog, brandedCatalogAliases, type GtCatalog } from "./agentvilleBrandCatalog.ts";

const readCatalog = (app: "web" | "desktop", locale: string): GtCatalog =>
  JSON.parse(
    NodeFS.readFileSync(
      new URL(`../../../apps/${app}/src/i18n/translations/${locale}.json`, import.meta.url),
      "utf8",
    ),
  );

const LOCALES = ["de", "es", "fr", "ja", "ko", "pl", "pt-BR", "ru", "sv", "zh"];

/** `t3` as a word of its own, so not `@t3tools`, `t3.chat` or `t3/add-search`. */
const T3_WORD = /(?<![\w./@:$-])t3(?![\w./:@-])/;
/** English texts whose `t3` is a branch prefix or a search word. */
const NOT_THE_CLI = [
  "For example, t3 or t3/ produces t3/add-search. Leave empty for no prefix.",
  "report bug problem t3 team send feedback agents tools automatic when i ask",
  "managed tunnel cloud other devices remote tunnels limit t3 chat",
];

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

describe("brandText", () => {
  it.each([
    ["T3 Code", "Agentville Code"],
    ["Restart T3 Code.", "Restart Agentville Code."],
    ["T3 Code's window", "Agentville Code's window"],
    ["Update the T3 Code desktop app", "Update the Agentville Code desktop app"],
    ["Start a T3 thread", "Start an Agentville Code thread"],
    ["A T3 Code server runs here", "An Agentville Code server runs here"],
    ["List T3 threads", "List Agentville Code threads"],
    ["This T3 home is unavailable", "This Agentville Code home is unavailable"],
    ["not a child of the T3 Server.", "not a child of the Agentville Code server."],
    ["T3 could not ask for approval", "Agentville Code could not ask for approval"],
    ["Sign in to T3 Connect", "Sign in to Connect"],
    ["a T3 Connect account", "a Connect account"],
    ["Upgrade on T3 Chat", "Upgrade on t3.chat"],
    ["Send this report to the T3 team?", "Send this report to the upstream team?"],
    ["T3", "Agentville Code"],
    ["\n  T3\n", "\n  Agentville Code\n"],
    ["Run `t3 connect status` there.", "Run `avcode connect status` there."],
    ["t3 update --channel stable", "avcode update --channel stable"],
    [
      "Run T3 Code's CLI as `t3` from any terminal.",
      "Run Agentville Code's CLI as `avcode` from any terminal.",
    ],
    ["as \\`t3\\` in WSL", "as \\`avcode\\` in WSL"],
    ["Failed to load the t3 command state.", "Failed to load the avcode command state."],
    ["Could not add t3 to PATH", "Could not add avcode to PATH"],
    ["Another t3 at ", "Another avcode at "],
    ["Stop t3 on ", "Stop avcode on "],
    ["installed the t3 command on first launch", "installed the avcode command on first launch"],
  ])("brands %j", (input, expected) => {
    expect(brandText(input)).toBe(expected);
  });

  it.each([
    "T3CODE_HOME",
    "VITE_T3CODE_RELAY_URL",
    "@t3tools/shared/devProxy",
    "t3code://open",
    "https://t3.codes/download",
    "https://github.com/pingdotgg/t3code",
    "com.t3tools.t3code",
    "x-t3code-desktop-frontend",
    "[!T3-INSIGHT-",
    "T3Wordmark",
    "isT3Storage",
    // `t3` as a value, a branch prefix, a path or part of a script for another computer.
    "t3",
    "For example, t3 or t3/ produces t3/add-search. Leave empty for no prefix.",
    "npx t3@latest",
    "~/.local/bin/t3",
    'T3_SYSTEM_EXECUTABLE="$(command -v t3 2>/dev/null || true)"',
    '[ "$T3_SYSTEM_VERSION" = "t3 v$T3_ARCHIVE_VERSION" ]',
    // Upstream profile folder names.
    "T3 Code (Alpha)",
    "T3 Code (Dev)",
    // Attributions and legal notices that name the company keep every word.
    "An unofficial fork based on the T3 Code source code. Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.",
    "Use at your own risk. T3 Tools’ liability is limited.",
  ])("leaves %j alone", (input) => {
    expect(brandText(input)).toBe(input);
  });

  it("brands a lone t3 only where all text is copy", () => {
    expect(brandText("t3")).toBe("t3");
    expect(brandCopy("t3")).toBe("avcode");
    expect(brandCopy("\n  t3\n")).toBe("\n  avcode\n");
    expect(brandCopy("Start a T3 thread")).toBe("Start an Agentville Code thread");
  });

  it("is idempotent", () => {
    for (const text of [
      "Start a T3 thread",
      "T3 Code",
      "Sign in to T3 Connect",
      "T3",
      "t3 serve",
    ]) {
      expect(brandText(brandText(text))).toBe(brandText(text));
    }
  });

  it("explains every rule", () => {
    for (const rule of [
      ...AGENTVILLE_BRAND_RULES,
      ...AGENTVILLE_CLI_BRAND_RULES,
      ...AGENTVILLE_BRAND_TRANSLATION_RULES,
    ]) {
      expect(rule.why.length).toBeGreaterThan(0);
    }
  });

  it("leaves no product name in the English catalogs but attributions", () => {
    for (const app of ["web", "desktop"] as const) {
      const left = Object.values(readCatalog(app, "en"))
        .flatMap(strings)
        .map(brandCopy)
        .filter((text) => /\bT3\b/.test(text) && !/\bT3 Tools\b/.test(text));
      expect(left).toEqual([]);
    }
  });

  it("leaves no t3 command in the English catalogs", () => {
    // A new upstream sentence that names the CLI in a way no rule knows shows up here.
    const left = Object.values(readCatalog("web", "en"))
      .flatMap(strings)
      .map(brandCopy)
      .filter((text) => T3_WORD.test(text));
    expect(left).toEqual(NOT_THE_CLI);
  });
});

describe("brandTranslatedText", () => {
  it.each([
    ["Der T3-Thread wird geladen", "Der Agentville-Code-Thread wird geladen"],
    ["einem T3-Connect-Konto", "einem Connect-Konto"],
    ["den T3-Code-Server", "den Agentville-Code-Server"],
    ["Démarrer un fil T3", "Démarrer un fil Agentville Code"],
    ["T3 Codes bakgrundstjänst", "Agentville Codes bakgrundstjänst"],
    ["T3 スレッドを作成", "Agentville Code スレッドを作成"],
    ["T3 Connect에 로그인", "Connect에 로그인"],
    ["T3 Code를 다시 시작", "Agentville Code를 다시 시작"],
    ["Die Haftung von T3 Tools ist beschränkt.", "Die Haftung von T3 Tools ist beschränkt."],
    ["t3 konnte nicht installiert werden", "avcode konnte nicht installiert werden"],
    ["Ein anderes t3 unter ", "Ein anderes avcode unter "],
    ["Führe `t3 connect link` auf dem Host aus", "Führe `avcode connect link` auf dem Host aus"],
    [
      "Zum Beispiel ergibt t3 oder t3/ den Namen t3/add-search.",
      "Zum Beispiel ergibt t3 oder t3/ den Namen t3/add-search.",
    ],
  ])("brands %j", (input, expected) => {
    expect(brandTranslatedText(input)).toBe(expected);
  });

  it("leaves no product name in any translated catalog but attributions", () => {
    for (const app of ["web", "desktop"] as const) {
      for (const locale of LOCALES) {
        const left = Object.values(readCatalog(app, locale))
          .flatMap(strings)
          .map(brandTranslatedText)
          .filter((text) => /\bT3\b/.test(text) && !/\bT3 Tools\b/.test(text));
        expect({ app, locale, left }).toEqual({ app, locale, left: [] });
      }
    }
  });
});

describe("the CLI's name in translations", () => {
  it.each(LOCALES)("has no t3 command left in %s", (locale) => {
    const left = Object.values(readCatalog("web", locale))
      .flatMap(strings)
      .map(brandTranslatedText)
      .filter((text) => T3_WORD.test(text) && !text.includes("t3/add-search"))
      .filter((text) => !/\bt3 (?:chat|team)\b/.test(text));
    expect(left).toEqual([]);
  });
});

describe("brandMessageValue", () => {
  it("brands strings in message trees and JSX data, never object keys", () => {
    const tree = [
      ["status", "select", { completed: "Started a T3 thread", other: "Starting a T3 thread" }],
    ];
    expect(brandMessageValue(tree, brandText)).toEqual([
      [
        "status",
        "select",
        {
          completed: "Started an Agentville Code thread",
          other: "Starting an Agentville Code thread",
        },
      ],
    ]);
    const jsx = [{ t: "a", i: 1, c: "Upgrade on T3 Chat" }, " ", "for more tunnels"];
    expect(brandMessageValue(jsx, brandText)).toEqual([
      { t: "a", i: 1, c: "Upgrade on t3.chat" },
      " ",
      "for more tunnels",
    ]);
  });

  it("returns the same value when nothing changes", () => {
    const tree = ["Thread on ", ["machine"]];
    expect(brandMessageValue(tree, brandText)).toBe(tree);
  });
});

describe("brandedCatalogAliases", () => {
  it("finds the hash format of every branded English message", () => {
    for (const app of ["web", "desktop"] as const) {
      const { aliases, unmatched } = brandedCatalogAliases(readCatalog(app, "en"));
      expect(unmatched).toEqual([]);
      expect(aliases.size).toBeGreaterThan(0);
    }
  });
});

describe("a translated catalog after the transform", () => {
  const english = readCatalog("desktop", "en");
  const german = readCatalog("desktop", "de");
  const webEnglish = readCatalog("web", "en");
  const webGerman = readCatalog("web", "de");
  const branded = {
    ...brandCatalog(german, brandedCatalogAliases(english).aliases),
    ...brandCatalog(webGerman, brandedCatalogAliases(webEnglish).aliases),
  };

  afterAll(async () => {
    await setLocale("en");
  });

  it("resolves a message the app hashes from branded source, and by its upstream hash", async () => {
    await initializeGT({
      defaultLocale: "en",
      locales: ["en", "de"],
      loadTranslations: async (locale) => (locale === "de" ? branded : {}),
    });
    await setLocale("de");

    // What the build makes of `msg("T3 Code failed to start")`: the app hashes this text.
    const fromBrandedSource = m(msg("Agentville Code failed to start"));
    expect(fromBrandedSource).not.toBe("Agentville Code failed to start");
    expect(fromBrandedSource).toContain("Agentville Code");
    expect(fromBrandedSource).not.toContain("T3");

    // A compiled template keeps the upstream hash; the catalog still has that key.
    expect(m(msg("T3 Code failed to start"))).toBe(fromBrandedSource);

    // A template with values, hashed as a message tree from the branded text.
    const organization = "Acme";
    const updates = m(msg`${{ organization }} manages Agentville Code updates.`);
    expect(updates).toContain("Acme");
    expect(updates).toContain("Agentville Code");
    expect(updates).not.toBe("Acme manages Agentville Code updates.");
  });
});
