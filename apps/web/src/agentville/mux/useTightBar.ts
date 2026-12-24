import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";

/**
 * Lets a bar's parts give way one after the other until the rest fits. `data-tight-1` to
 * `data-tight-<steps>` on the bar say which have, for its classes; `tight` is their number. It is
 * measured before the page draws, because names, states and labels differ too much for breakpoints.
 */
export function useTightBar(steps: number) {
  const shown = useRef<HTMLElement>(null);
  const [tight, setTight] = useState(0);
  const fit = useStableCallback(() => {
    const node = shown.current;
    if (!node) return;
    for (let step = 1; step <= steps; step++) node.removeAttribute(`data-tight-${step}`);
    let gone = 0;
    while (gone < steps && node.scrollWidth > node.clientWidth)
      node.setAttribute(`data-tight-${++gone}`, "");
    setTight(gone);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the bar again after every render, which may have changed a name, a state or a label
  useLayoutEffect(fit);
  /** The bar's ref: it may come and go with the number of panes. */
  const bar = useStableCallback((node: HTMLElement | null) => {
    if (!node) return undefined;
    shown.current = node;
    const stop = observeResize(node, fit);
    return () => {
      stop();
      shown.current = null;
    };
  });
  return { bar, tight };
}

/**
 * Room for a name's first dozen characters, for `min-w-(--name)`. A bar's last step takes it back,
 * so that a tiny pane can still be closed.
 */
export const nameRoom = (name: string) =>
  ({ "--name": `${Math.min(name.length, 12)}ch` }) as CSSProperties;
