import { hashContent } from "gt-i18n/internal";

import { brandCopy, brandMessageValue, brandTranslatedText } from "./agentvilleBrand.ts";

/**
 * A GT catalog maps each message's hash to its translation. The key is the hash of the English
 * source: the compiler works it out at build time for most templates and `<T>`, and the app works it
 * out when it runs for the rest (`msg("...")`, a template with no values, everything in dev, and the
 * desktop app, which has no GT compiler).
 */
export type GtCatalog = Readonly<Record<string, unknown>>;

/** The data formats GT hashes catalog sources in. `en.json` does not say which one a key used. */
const FORMATS = ["MESSAGE_TREE", "JSX"] as const;

type CatalogSource = Parameters<typeof hashContent>[0];

function hashOf(source: unknown, format: (typeof FORMATS)[number]): string {
  // Catalog values are GT's JSON forms of message trees and JSX, as `gt generate` wrote them.
  return hashContent(source as CatalogSource, { $format: format });
}

/**
 * The keys that branded English source hashes to, by original key. Each entry is the hash of the
 * English source after `brandCopy`, in the format its original key was made in. A message with
 * context, a length limit or a review flag hashes with that metadata, which `en.json` does not keep;
 * its alias is left out and it is listed in `unmatched`.
 */
export function brandedCatalogAliases(english: GtCatalog): {
  readonly aliases: ReadonlyMap<string, string>;
  readonly unmatched: ReadonlyArray<string>;
} {
  const aliases = new Map<string, string>();
  const unmatched: string[] = [];
  for (const [key, source] of Object.entries(english)) {
    const branded = brandMessageValue(source, brandCopy);
    if (branded === source) continue;
    const format = FORMATS.find((candidate) => hashOf(source, candidate) === key);
    if (format === undefined) {
      unmatched.push(key);
      continue;
    }
    const alias = hashOf(branded, format);
    if (alias !== key) aliases.set(key, alias);
  }
  return { aliases, unmatched };
}

/**
 * Brands a translated catalog: swaps the product names in every value, and copies each message
 * whose English source names the product to the key its branded English hashes to, so a lookup
 * by either the original or the branded hash finds it. An existing key is never overwritten.
 */
export function brandCatalog(
  catalog: GtCatalog,
  aliases: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(catalog)) {
    result[key] = brandMessageValue(value, brandTranslatedText);
  }
  for (const [key, alias] of aliases) {
    if (key in result && !(alias in result)) result[alias] = result[key];
  }
  return result;
}
