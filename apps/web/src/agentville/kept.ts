import { useLayoutEffect, useRef, useState } from "react";

import { isPaletteCommandRunning } from "../commandPaletteStore";
import { onVillage } from "./address";

const kept = new Map<string, unknown>();

/**
 * What a person typed or chose in a window. A command of the palette can close the window, put
 * another in its place or leave the page: the window then opens with it again the next time. Closing
 * it by hand lets go of it.
 */
export function useKept<T>(key: string, initial: T) {
  const [value, setValue] = useState(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const latest = useRef(value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only as the window goes is it known why
  useLayoutEffect(() => {
    const here = onVillage();
    return () => {
      if (isPaletteCommandRunning() || onVillage() !== here) kept.set(key, latest.current);
      else kept.delete(key);
    };
  }, [key]);
  function set(next: T) {
    latest.current = next;
    setValue(next);
  }
  return [value, set] as const;
}
