/**
 * The legacy panel keys: `/`, `\`, F, O, V, J/K and Esc. Text fields and the terminal keep theirs, and
 * every chord with ⌘/Ctrl/Alt is left to T3 Code (⌘K stays its command palette).
 */
import { useEffect, useEffectEvent } from "react";

interface PanelKeys {
  readonly popoverOpen: boolean;
  readonly onSearch: () => void;
  readonly onCollapseKey: () => void;
  readonly onToggleFull: () => void;
  readonly onOpen: () => void;
  readonly onNextView: () => void;
  readonly onJump: (direction: 1 | -1) => void;
  readonly onEscape: () => void;
}

export const OWNS_KEYS =
  "input, textarea, select, [contenteditable=true], [data-agentville-terminal-pane], [role=dialog], [role=menu], [role=listbox]";

/** A dialog on top takes every key. A message card that only sits in the page (no open state) doesn't. */
export const OPEN_DIALOG = "dialog[open], [role=dialog][data-open]";

export function usePanelKeys(keys: PanelKeys): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    // An open popover closes itself on Esc and keeps every other key.
    if (keys.popoverOpen || document.querySelector(OPEN_DIALOG)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(OWNS_KEYS)) return;
    const key = event.key.toLowerCase();
    // "Village only" hides every panel, so only the village's keys work; Esc leaves it, or closes
    // the village column beside the full panel, before it does anything here.
    if (document.querySelector('[data-zen="true"]')) return;
    if (key === "escape" && document.querySelector('[data-dismissible="true"]')) return;
    if (key === "/") keys.onSearch();
    else if (key === "\\") keys.onCollapseKey();
    else if (key === "f") keys.onToggleFull();
    else if (key === "o") keys.onOpen();
    else if (key === "v") keys.onNextView();
    else if (key === "j") keys.onJump(1);
    else if (key === "k") keys.onJump(-1);
    else if (key === "escape") keys.onEscape();
    else return;
    event.preventDefault();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One document listener for the panel's keys.
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
}
