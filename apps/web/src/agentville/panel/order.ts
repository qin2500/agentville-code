import type { Agent } from "@t3tools/agentville-client";

const RANK_KEY = "va.rank";
const MAX_RANKS = 5000;

interface SavedRanks {
  readonly next?: number;
  readonly ids?: Record<string, number>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function readSavedRanks(storage: StorageLike | null): SavedRanks | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RANK_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as SavedRanks) : null;
  } catch {
    return null;
  }
}

function writeSavedRanks(storage: StorageLike | null, next: number, ranks: Map<string, number>) {
  if (!storage) return;
  try {
    storage.setItem(RANK_KEY, JSON.stringify({ next, ids: Object.fromEntries(ranks) }));
  } catch {
    // Private browsing or blocked storage: keep ranks in memory.
  }
}

export interface OrderTracker {
  readonly observe: (agents: ReadonlyArray<Agent>) => void;
  readonly rank: (agent: Agent) => number;
  readonly byRank: (a: Agent, b: Agent) => number;
  readonly reset: () => void;
}

export function createOrderTracker(storage: StorageLike | null = defaultStorage()): OrderTracker {
  const ranks = new Map<string, number>();
  let next = 0;
  let seeded = false;

  const hydrate = () => {
    ranks.clear();
    const saved = readSavedRanks(storage);
    if (saved?.ids) {
      for (const [id, value] of Object.entries(saved.ids)) {
        if (typeof value === "number") ranks.set(id, value);
      }
    }
    next = typeof saved?.next === "number" ? saved.next : ranks.size;
    seeded = ranks.size > 0;
  };

  hydrate();

  const observe = (agents: ReadonlyArray<Agent>) => {
    const fresh = agents.filter((a) => !ranks.has(a.id));
    if (fresh.length === 0) return;
    const ordered = !seeded
      ? [...fresh].sort(
          (a, b) => (a.lastActivityAt || 0) - (b.lastActivityAt || 0) || (a.id < b.id ? -1 : 1),
        )
      : fresh;
    for (const agent of ordered) {
      ranks.set(agent.id, next++);
    }
    seeded = true;
    if (ranks.size > MAX_RANKS) {
      const excess = ranks.size - MAX_RANKS;
      let removed = 0;
      for (const key of ranks.keys()) {
        ranks.delete(key);
        removed += 1;
        if (removed >= excess) break;
      }
    }
    writeSavedRanks(storage, next, ranks);
  };

  const rank = (agent: Agent): number => ranks.get(agent.id) ?? Number.MAX_SAFE_INTEGER;
  const byRank = (a: Agent, b: Agent): number => rank(a) - rank(b);

  return {
    observe,
    rank,
    byRank,
    reset: hydrate,
  };
}

/**
 * While the user is engaged with the panel (`hold`), existing keys keep their relative order
 * and newcomers insert directly after their predecessor in `nextKeys`, matching legacy `syncNodes`.
 */
export function mergeHeldOrder<T>(
  prevKeys: ReadonlyArray<string>,
  nextItems: ReadonlyArray<T>,
  keyOf: (item: T) => string,
  hold: boolean,
): ReadonlyArray<T> {
  if (!hold || prevKeys.length === 0) return nextItems;
  const byKey = new Map(nextItems.map((item) => [keyOf(item), item]));
  const order: string[] = [];
  for (const key of prevKeys) {
    if (byKey.has(key)) order.push(key);
  }
  const have = new Set(order);
  const nextKeys = nextItems.map(keyOf);
  for (let i = 0; i < nextKeys.length; i++) {
    const key = nextKeys[i]!;
    if (have.has(key)) continue;
    let j = i - 1;
    while (j >= 0 && !have.has(nextKeys[j]!)) j--;
    const insertAt = j < 0 ? 0 : order.indexOf(nextKeys[j]!) + 1;
    order.splice(insertAt, 0, key);
    have.add(key);
  }
  return order.map((key) => byKey.get(key)!);
}

function defaultStorage(): StorageLike | null {
  return typeof localStorage !== "undefined" ? localStorage : null;
}
