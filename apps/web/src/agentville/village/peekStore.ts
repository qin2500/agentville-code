import { create } from "zustand";

// Whether the village peek is open beside the full panel: the top bar's toggle and the column share
// it. Remembered in Agentville's shape (`va.peek`).
const OPEN_KEY = "va.peek";

function read(): { full?: unknown } | null {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null") as { full?: unknown } | null;
  } catch {
    return null;
  }
}

export const usePeekStore = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: read()?.full === true,
  setOpen(open) {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify({ ...read(), full: open }));
    } catch {
      // Blocked storage: the peek still works, it is just not remembered.
    }
    set({ open });
  },
}));
