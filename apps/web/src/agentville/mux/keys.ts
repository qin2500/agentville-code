/**
 * Ghostty's split keys, only with two or more panes (alone, every key stays the terminal's).
 * macOS: ⌘⌥-arrow goto_split, ⌘[ ⌘] previous/next, ⌘⌃-arrow resize_split, ⌘⌃= equalize, ⌘⇧W close.
 * Elsewhere Ctrl+Alt-arrow, Ctrl+Shift+[ ], Ctrl+Shift-arrow, Ctrl+Shift+=, Ctrl+Shift+W.
 */
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { eventDocument } from "../../lib/ownerWindow";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import type { MuxDirection } from "./model";

export type MuxKeyAction =
  | { readonly kind: "goto"; readonly direction: MuxDirection }
  | { readonly kind: "cycle"; readonly step: 1 | -1 }
  | { readonly kind: "nudge"; readonly direction: MuxDirection }
  | { readonly kind: "equalize" }
  | { readonly kind: "close" };

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

const ARROWS: Readonly<Record<string, MuxDirection>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

export function muxKeyAction(
  event: KeyLike,
  panes: number,
  platform = navigator.platform,
): MuxKeyAction | null {
  if (panes < 2) return null;
  const direction = ARROWS[event.key];
  const { code, metaKey: meta, ctrlKey: ctrl, altKey: alt, shiftKey: shift } = event;
  const bracket = code === "BracketLeft" || code === "BracketRight";
  const step = code === "BracketRight" ? 1 : -1;
  if (isMacPlatform(platform)) {
    if (!meta) return null;
    if (direction && alt && !ctrl && !shift) return { kind: "goto", direction };
    if (direction && ctrl && !alt && !shift) return { kind: "nudge", direction };
    if (code === "Equal" && ctrl && !alt) return { kind: "equalize" };
    if (bracket && !ctrl && !alt && !shift) return { kind: "cycle", step };
    if (code === "KeyW" && shift && !ctrl && !alt) return { kind: "close" };
    return null;
  }
  // Plain Ctrl+[ is Esc in a terminal, so the cycle keys need Shift here.
  if (!ctrl || meta) return null;
  if (direction && alt && !shift) return { kind: "goto", direction };
  if (direction && shift && !alt) return { kind: "nudge", direction };
  if (!shift || alt) return null;
  if (code === "Equal") return { kind: "equalize" };
  if (bracket) return { kind: "cycle", step };
  if (code === "KeyW") return { kind: "close" };
  return null;
}

/**
 * Whether a focused engine terminal keeps this key from the app: a split key, with one pane (the
 * PTY gets it) or more. The app's thread keys use the same Ctrl+Shift+[ ] outside macOS.
 */
export function engineTerminalKeeps(event: KeyboardEvent): boolean {
  return (
    getTerminalFocusOwner(eventDocument(event)) === "agentville" && muxKeyAction(event, 2) !== null
  );
}
