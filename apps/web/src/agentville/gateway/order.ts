import { useState } from "react";
import type { Item } from "./mail";
import { idOf } from "./popup";

/** When it is carried out if nobody chooses; never, for one that waits for the person. */
const due = (item: Item) =>
  ("id" in item ? !item.held && item.autoAt : item.deadline) || Number.POSITIVE_INFINITY;

/** The soonest first. Those in `known` keep the order they have there, a new one goes among them. */
export function inOrder(items: readonly Item[], known: readonly string[]) {
  const place = new Map(items.map((item) => [item, known.indexOf(idOf(item))]));
  const at = (item: Item) => place.get(item) ?? -1;
  const ordered = items.filter((item) => at(item) >= 0).sort((a, b) => at(a) - at(b));
  for (const item of items.filter((item) => at(item) < 0).sort((a, b) => due(a) - due(b))) {
    const later = ordered.findIndex((other) => due(other) > due(item));
    ordered.splice(later < 0 ? ordered.length : later, 0, item);
  }
  return ordered;
}

/**
 * While the pop-up is in use, a new countdown (a pause that ended, a message put on hold) changes
 * no places: a card would move from under the pointer, or lose the focus on its way.
 */
export function useOrder(items: readonly Item[], inUse: boolean) {
  const [known, remember] = useState<readonly string[]>([]);
  const ordered = inOrder(items, inUse ? known : []);
  const ids = ordered.map(idOf);
  if (ids.join(" ") !== known.join(" ")) remember(ids);
  return ordered;
}
