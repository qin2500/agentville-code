interface Clicks {
  select(id: string | null, options?: { pan?: boolean }): void;
  activate(id: string, at: { x: number; y: number }): void;
}

/**
 * A double click in the village acts on the agent under its first click, as one in the list does.
 * The village would open whoever is there at the second: agents walk, and a poll can move them.
 * `detail` is the browser's count: a click that comes too late for a double click is a new one.
 *
 * It listens on the whole page: the first click can open the list, which then lies under the pointer.
 */
export function keepFirstClick(canvas: HTMLElement, clicks: Clicks, signal: AbortSignal): Clicks {
  let count = 0;
  let picked: string | null = null;
  let first: string | null = null;
  const on = <K extends "pointerdown" | "mousedown" | "mouseup" | "click" | "dblclick">(
    type: K,
    listener: (event: DocumentEventMap[K]) => void,
  ) => document.addEventListener(type, listener, { capture: true, signal });
  on("pointerdown", () => {
    picked = null;
  });
  on("mousedown", (event) => {
    count = event.detail;
    if (count < 2) first = null;
  });
  // After pointerup, on which the village selects.
  on("mouseup", () => {
    count = 0;
  });
  on("click", (event) => {
    if (event.detail === 1) first = event.target === canvas ? picked : null;
    else if (event.detail > 1 && first !== null && event.target !== canvas)
      event.stopImmediatePropagation();
  });
  on("dblclick", (event) => {
    if (first === null) return;
    event.stopImmediatePropagation();
    clicks.activate(first, { x: event.clientX, y: event.clientY });
  });
  return {
    select(id, options) {
      if (count > 1 && id !== first) return;
      picked = id;
      clicks.select(id, options);
    },
    // The first click was on no agent, so one that has walked there since doesn't open.
    activate() {},
  };
}
