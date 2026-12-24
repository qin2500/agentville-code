import { AGENTVILLE_CODE_CLI_NAME } from "./agentvilleCodeIdentity.ts";

/**
 * Product names the build swaps in user-visible text (apps/web/vite/agentvilleBrand.ts). Each rule
 * needs "T3" then a space, a hyphen or the end of the text, so identifiers, paths, URLs, env names,
 * `@t3tools/*`, `T3CODE_*` and protocol ids never match.
 */

export interface AgentvilleBrandRule {
  readonly find: RegExp;
  readonly replace: string;
  /** Why the phrase changes the way it does. */
  readonly why: string;
}

/**
 * Text that names T3 Tools, Inc. is an attribution or a legal notice (such as "An unofficial fork
 * based on the T3 Code source code. Not affiliated with ... T3 Tools, Inc."), so it keeps every word.
 */
const ATTRIBUTION = /\bT3 Tools\b/;

/**
 * Whole literals that name an upstream install on disk (profile folders), not the product.
 * Renaming them would point the app at folders that do not exist.
 */
export const AGENTVILLE_BRAND_KEPT_LITERALS: ReadonlySet<string> = new Set([
  "T3 Code (Alpha)",
  "T3 Code (Dev)",
]);

/** For messages about an upstream install beside this app: the build rewrites the names elsewhere. */
export const UPSTREAM_PRODUCT_NAME = "T3 Code";
export const UPSTREAM_CLI_NAME = "t3";

/** English rules, in order. The source the build compiles is English. */
export const AGENTVILLE_BRAND_RULES: ReadonlyArray<AgentvilleBrandRule> = [
  {
    find: /\bT3 Connect\b/g,
    replace: "Connect",
    why: "T3's hosted relay and account service. This fork turns it off; the copy that remains says Connect.",
  },
  {
    find: /\bT3 Chat\b/g,
    replace: "t3.chat",
    why: "T3's separate chat product, which paid relay plans link to. Named by its domain, as a plain reference.",
  },
  {
    find: /\b([Tt])he T3 team\b/g,
    replace: "$1he upstream team",
    why: "Feedback reports go to the upstream project, not to this fork.",
  },
  {
    find: /\b([Aa]) T3 (?=Code(?=s?\b)|Server\b|[a-z])/g,
    replace: "$1n T3 ",
    why: "Keeps the article right: a T3 thread becomes an Agentville Code thread.",
  },
  {
    find: /\bT3 Code(?=s?\b)/g,
    replace: "Agentville Code",
    why: "The product name.",
  },
  {
    find: /\bT3 Server\b/g,
    replace: "Agentville Code server",
    why: "The app's own server.",
  },
  {
    find: /\bT3(?= [a-z])/g,
    replace: "Agentville Code",
    why: "Short form of the product name before a noun or verb: T3 thread, T3 home, T3 server, T3 could not.",
  },
  {
    find: /^(\s*)T3(\s*)$/,
    replace: "$1Agentville Code$2",
    why: "A label that is only the short product name, such as a badge or an aria-label.",
  },
];

/** Any `t3` that stands alone as a word, not as part of a path, a package, a flag or a branch name. */
const CLI_WORD = String.raw`(?<![\w./@:$-])t3(?![\w./:@-])`;

/** Text to look at before parsing a module: the product name, or `t3` as a word. */
export const AGENTVILLE_BRAND_CANDIDATE = new RegExp(String.raw`T3|${CLI_WORD}`);

/**
 * The CLI's name. `t3` is also a wire value ("t3" owns a credential), a git branch prefix and part
 * of shell scripts the desktop app sends to a host, so English names the phrases it is copy in.
 */
export const AGENTVILLE_CLI_BRAND_RULES: ReadonlyArray<AgentvilleBrandRule> = [
  {
    find: /(?<![\w./@:$-])t3(?= (?:app|auth|browser|connect|doctor|environment|feedback|install|mcp|pair|policy|project|serve|service|status|theme|thread|trace|triage|uninstall|up|update|usage|workflow)\b)/g,
    replace: AGENTVILLE_CODE_CLI_NAME,
    why: "A command to run in a terminal.",
  },
  {
    find: /(?<=`)t3(?=\\?`)/g,
    replace: AGENTVILLE_CODE_CLI_NAME,
    why: "The CLI, quoted as code. A template literal writes the closing backtick with a backslash.",
  },
  {
    find: /(?<![\w./@:$-])t3(?= (?:commands?|launcher)\b)/g,
    replace: AGENTVILLE_CODE_CLI_NAME,
    why: "The t3 command and its launcher.",
  },
  {
    find: /\b([Ii]nstall(?:ed)?|[Rr]emove|[Aa]dd(?:ed)?|[Rr]ecord|[Ss]top|[Rr]estart|[Aa]nother) t3(?![\w./:@-])/g,
    replace: `$1 ${AGENTVILLE_CODE_CLI_NAME}`,
    why: "Settings and update messages that say what happens to the command.",
  },
];

/** Every `t3` word in a translation is the CLI, apart from t3.chat's old name and search words. */
const CLI_TRANSLATION_RULE: AgentvilleBrandRule = {
  find: new RegExp(String.raw`${CLI_WORD}(?! (?:chat|team)\b)`, "g"),
  replace: AGENTVILLE_CODE_CLI_NAME,
  why: "The CLI's name in any sentence of a translation.",
};
/** The branch prefix example: "For example, t3 or t3/ produces t3/add-search." */
const BRANCH_PREFIX_EXAMPLE = /\bt3\/add-search\b/;

/**
 * Extra rules for translated catalogs, applied after the English rules. Other languages join the
 * name with a hyphen (de "T3-Thread", sv "T3-tråd") or put it after the noun (fr "fil T3").
 */
export const AGENTVILLE_BRAND_TRANSLATION_RULES: ReadonlyArray<AgentvilleBrandRule> = [
  { find: /\bT3-Connect\b/g, replace: "Connect", why: "T3 Connect, joined with a hyphen." },
  { find: /\bT3-Chat\b/g, replace: "t3.chat", why: "T3 Chat, joined with a hyphen." },
  { find: /\bT3-Code\b/g, replace: "Agentville-Code", why: "T3 Code in a compound word." },
  { find: /\bT3(?=-)/g, replace: "Agentville-Code", why: "Short product name in a compound word." },
  { find: /\bT3\b/g, replace: "Agentville Code", why: "Short product name in any other position." },
];

function applyRules(text: string, rules: ReadonlyArray<AgentvilleBrandRule>): string {
  let result = text;
  for (const rule of rules) result = result.replace(rule.find, rule.replace);
  return result;
}

function isKept(text: string): boolean {
  return (
    !AGENTVILLE_BRAND_CANDIDATE.test(text) ||
    ATTRIBUTION.test(text) ||
    AGENTVILLE_BRAND_KEPT_LITERALS.has(text)
  );
}

/** Swaps T3 product names in English text. Returns `text` itself when nothing changes. */
export function brandText(text: string): string {
  if (isKept(text)) return text;
  return applyRules(applyRules(text, AGENTVILLE_BRAND_RULES), AGENTVILLE_CLI_BRAND_RULES);
}

/**
 * `brandText` for text that is always copy: JSX text and the English catalogs. There a lone `t3`,
 * as in `<code>t3</code>`, is the CLI and not a value.
 */
export function brandCopy(text: string): string {
  const branded = brandText(text);
  return branded.trim() === "t3" ? branded.replace("t3", AGENTVILLE_CODE_CLI_NAME) : branded;
}

/** Swaps T3 product names in a translation, in any catalog language. */
export function brandTranslatedText(text: string): string {
  if (isKept(text)) return text;
  const named = applyRules(brandText(text), AGENTVILLE_BRAND_TRANSLATION_RULES);
  return BRANCH_PREFIX_EXAMPLE.test(named) ? named : applyRules(named, [CLI_TRANSLATION_RULE]);
}

/**
 * Applies `brand` to every string in a catalog value (a GT message tree or JSX data). Object keys,
 * such as select branch names and element fields, are left alone. Unchanged parts keep their identity.
 */
export function brandMessageValue(value: unknown, brand: (text: string) => string): unknown {
  if (typeof value === "string") return brand(value);
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const branded = brandMessageValue(item, brand);
      if (branded !== item) changed = true;
      return branded;
    });
    return changed ? next : value;
  }
  if (value !== null && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const branded = brandMessageValue(item, brand);
      if (branded !== item) changed = true;
      next[key] = branded;
    }
    return changed ? next : value;
  }
  return value;
}
