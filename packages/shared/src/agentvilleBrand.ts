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
  return !text.includes("T3") || ATTRIBUTION.test(text) || AGENTVILLE_BRAND_KEPT_LITERALS.has(text);
}

/** Swaps T3 product names in English text. Returns `text` itself when nothing changes. */
export function brandText(text: string): string {
  if (isKept(text)) return text;
  return applyRules(text, AGENTVILLE_BRAND_RULES);
}

/** Swaps T3 product names in a translation, in any catalog language. */
export function brandTranslatedText(text: string): string {
  if (isKept(text)) return text;
  return applyRules(applyRules(text, AGENTVILLE_BRAND_RULES), AGENTVILLE_BRAND_TRANSLATION_RULES);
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
