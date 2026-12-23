// Port of upstream web/src/order.js: every list breaks ties by a persisted first-seen rank, so rows
// don't jump around as the engine's order changes.
import * as S from "effect/Schema";
import type { Agent } from "@t3tools/agentville-client";
import { getLocalStorageItem, setLocalStorageItem } from "../../hooks/useLocalStorage";

const KEY = "agentville.rank";
const Saved = S.Struct({ next: S.Number, ids: S.Record(S.String, S.Number) });
let state: { next: number; ranks: Map<string, number> } | null = null;

function load() {
  let saved: typeof Saved.Type | null = null;
  try {
    saved = getLocalStorageItem(KEY, Saved);
  } catch {
    // A value this build can't read starts the ranks again.
  }
  return { next: saved?.next ?? 0, ranks: new Map(Object.entries(saved?.ids ?? {})) };
}

const rank = (agent: Agent) => state?.ranks.get(agent.id) ?? Number.MAX_SAFE_INTEGER;

/** Ranks agents not seen before; the very first list is seeded oldest activity first. */
export function observe(agents: readonly Agent[]) {
  const s = (state ??= load());
  const fresh = agents.filter((a) => !s.ranks.has(a.id));
  if (fresh.length) {
    const seed =
      s.ranks.size === 0
        ? [...fresh].sort((a, b) => a.lastActivityAt - b.lastActivityAt || (a.id < b.id ? -1 : 1))
        : fresh;
    for (const a of seed) s.ranks.set(a.id, s.next++);
    // As upstream: keeps the newest 5000 ids.
    for (const id of [...s.ranks.keys()].slice(0, Math.max(0, s.ranks.size - 5000)))
      s.ranks.delete(id);
    try {
      setLocalStorageItem(KEY, { next: s.next, ids: Object.fromEntries(s.ranks) }, Saved);
    } catch {
      // Storage full or blocked: the order still holds for this page.
    }
  }
  return rank;
}
