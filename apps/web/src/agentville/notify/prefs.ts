import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { AlertPrefs } from "./alerts";
import type { NotifyKinds } from "./transitions";

interface NotifyPrefs extends AlertPrefs {
  readonly sound: boolean;
  readonly set: (patch: { sound?: boolean; click?: boolean }) => void;
  readonly setKind: (kind: keyof NotifyKinds, on: boolean) => void;
}

/** Everything is off until turned on, as in legacy. */
export const useNotifyPrefs = create<NotifyPrefs>()(
  persist(
    (set) => ({
      sound: false,
      click: false,
      kinds: { input: false, finished: false, checks: false },
      set: (patch) => set(patch),
      setKind: (kind, on) => set((state) => ({ kinds: { ...state.kinds, [kind]: on } })),
    }),
    { name: "agentville.notify" },
  ),
);
