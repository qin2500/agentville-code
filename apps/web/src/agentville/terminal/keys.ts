/**
 * The keys an engine terminal keeps (B11): Shift+Esc closes, Shift+Enter types ESC CR, ⌘F or
 * Ctrl+Shift+F finds, ⌘K or Ctrl+Shift+K clears the view. Every other key, Esc included, goes to
 * the PTY; copy and paste are the Ghostty surface's own.
 */
import { resolveEventKeys, type ShortcutEventLike } from "@t3tools/shared/keybindingMatching";
import { isMacPlatform } from "@t3tools/shared/keybindings";

export type TerminalKeyAction = "close" | "newline" | "find" | "clear";

/** ESC CR: Claude Code reads it as a new line in its prompt, not a submit. */
export const NEWLINE_INPUT = "\x1b\r";

export function terminalKeyAction(
  event: ShortcutEventLike,
  platform: string = navigator.platform,
): TerminalKeyAction | null {
  if (event.type !== undefined && event.type !== "keydown") return null;
  const plainShift = event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
  if (event.key === "Escape" && event.shiftKey) return "close";
  if (event.key === "Enter" && plainShift) return "newline";
  const mac = isMacPlatform(platform);
  const primary = mac
    ? event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    : event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey;
  if (!primary) return null;
  const keys = resolveEventKeys(event);
  if (keys.has("f")) return "find";
  if (keys.has("k")) return "clear";
  return null;
}

/**
 * What the surface sends through `onData` without anyone typing: mouse reports (SGR, urxvt, X10)
 * and focus reports. Everything else there is a key, a paste or composed text.
 */
const REPORT = /^\x1b\[(?:[IO]$|M|<?\d+;\d+;\d+[Mm])/;

export const isTypedInput = (data: string) => !REPORT.test(data);

/**
 * Written locally to clear the view: the screen and the scrollback. The app is then asked to
 * repaint (SIGWINCH), so a TUI or a shell prompt redraws on the empty screen.
 */
export const CLEAR_VIEW = "\x1b[H\x1b[2J\x1b[3J";
