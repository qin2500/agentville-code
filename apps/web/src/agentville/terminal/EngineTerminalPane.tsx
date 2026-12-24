/**
 * One engine terminal (B8–B11): the agent's PTY on the engine, drawn by T3's Ghostty surface. The
 * pane borrows the terminal from the registry while mounted and gives it back on unmount, so it
 * stays live (hidden) for instant switching. TERM-B puts several of these in a split layout.
 */
import { useGT } from "gt-react";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { TerminalFindMatch } from "@t3tools/terminal-ghostty/surface";

import { Button } from "../../components/ui/button";
import { useStableCallback } from "../../hooks/useStableCallback";
import { isEditableFocused } from "../../lib/editableFocus";
import { cn } from "../../lib/utils";
import type { TerminalHandle } from "./handle";
import { acquireTerminal, releaseTerminal } from "./registry";
import { useNoticeText, useTerminalBelow, useTerminalState } from "./useTerminalState";

export interface EngineTerminalPaneProps {
  readonly agentId: string;
  /** For "Starting …" while there is nothing to show yet. */
  readonly name: string;
  /** Give the terminal the keyboard whenever this turns true. */
  readonly focused?: boolean;
  /** A new one gives it the keyboard again; not `asked`, only if no text field or dialog has it. */
  readonly turn?: { readonly asked: boolean };
  /** Shift+Esc. The session keeps running. */
  readonly onClose?: () => void;
  /** A click or the keyboard landed in this pane. */
  readonly onFocus?: () => void;
  /** First look at every key; return true to keep it from the terminal (split shortcuts). */
  readonly onKey?: (event: KeyboardEvent) => boolean;
  /** The pane's terminal, once mounted, and null after. Headers read state and act through it. */
  readonly onHandle?: (handle: TerminalHandle | null) => void;
  readonly className?: string;
}

interface FindState {
  readonly query: string;
  readonly matches: readonly TerminalFindMatch[];
  readonly active: number;
}

/** A text field or a dialog has the keyboard. A terminal's own field is not one. */
function keyboardTaken() {
  const active = document.activeElement;
  if (!active || active.closest("[data-agentville-terminal]")) return false;
  return isEditableFocused(active) || active.closest('[role$="dialog"], dialog') !== null;
}

export function EngineTerminalPane({
  agentId,
  name,
  focused = false,
  turn,
  onClose,
  onFocus,
  onKey,
  onHandle,
  className,
}: EngineTerminalPaneProps) {
  const gt = useGT();
  const noticeText = useNoticeText();
  const [handle, setHandle] = useState<TerminalHandle | null>(null);
  const state = useTerminalState(handle);
  const below = useTerminalBelow(handle);
  const [find, setFind] = useState<FindState | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const close = useStableCallback(() => onClose?.());
  const key = useStableCallback((event: KeyboardEvent) => onKey?.(event) ?? false);
  const reportHandle = useStableCallback((next: TerminalHandle | null) => onHandle?.(next));
  const openFind = useStableCallback(() => {
    setFind((current) => {
      const selection = handle?.terminal?.getSelection() ?? "";
      const query = selection && !selection.includes("\n") ? selection : (current?.query ?? "");
      return { query, matches: [], active: -1 };
    });
    requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  });

  const mountTerminal = (element: HTMLDivElement) => {
    const next = acquireTerminal(agentId);
    next.mount(element, { onClose: close, onFind: openFind, onKey: key });
    setHandle(next);
    reportHandle(next);
    return () => {
      releaseTerminal(next);
      setHandle(null);
      reportHandle(null);
    };
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the keyboard to the imperative Ghostty surface when the pane becomes focused
  useEffect(() => {
    if (!handle || !focused) return;
    if (!turn || turn.asked || !keyboardTaken()) handle.focus();
    // A (re-)attach gives the keyboard back unless something else in the page took it.
    return handle.session.on("attached", () => {
      const active = document.activeElement;
      if (!active || active === document.body || handle.element.contains(active)) handle.focus();
    });
  }, [handle, focused, turn]);

  const runFind = (query: string, direction: 1 | -1, incremental: boolean) => {
    const terminal = handle?.terminal;
    if (!terminal) return;
    if (!query) {
      terminal.clearFindCache();
      setFind({ query, matches: [], active: -1 });
      return;
    }
    const matches = terminal.findMatches(query);
    const previous = find?.query === query ? find.active : -1;
    const start = incremental ? Math.max(previous, 0) : previous + direction;
    const active = matches.length === 0 ? -1 : (start + matches.length) % matches.length;
    if (active >= 0) terminal.revealMatch(matches[active]!, query);
    setFind({ query, matches, active });
  };

  const closeFind = () => {
    setFind(null);
    handle?.terminal?.clearSelection();
    handle?.focus();
  };

  const onFindKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const mac = isMacPlatform(navigator.platform);
    if (event.key === "Enter") {
      event.preventDefault();
      runFind(event.currentTarget.value, event.shiftKey ? -1 : 1, false);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeFind();
    } else if ((mac ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.currentTarget.select();
    }
  };

  const notice = state?.notice ?? null;
  const count = find?.matches.length ?? 0;
  return (
    <div
      className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col bg-background", className)}
      data-agentville-terminal-pane={agentId}
      data-terminal-owner="agentville"
      onPointerDownCapture={() => onFocus?.()}
      onFocusCapture={() => onFocus?.()}
    >
      <div
        ref={mountTerminal}
        role="group"
        aria-label={gt`Terminal: ${{ name }}`}
        className="relative min-h-0 flex-1 overflow-hidden"
      />
      {state?.waiting ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
          {gt`Starting ${{ name }}…`}
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-dropped={notice.kind === "dropped" ? "" : undefined}
          className={cn(
            "pointer-events-none absolute top-2 left-1/2 max-w-[90%] -translate-x-1/2 overflow-hidden rounded-md border bg-popover text-popover-foreground text-xs shadow-sm",
            notice.kind === "dropped" ? "border-warning/40" : "border-border",
          )}
        >
          <div
            className={cn(
              "px-3 py-1.5",
              notice.kind === "dropped" && "bg-warning/16 text-warning-foreground",
            )}
          >
            {noticeText(notice)}
          </div>
        </div>
      ) : null}
      {below ? (
        <Button
          size="xs-pill"
          variant={below === "new" ? "default" : "outline"}
          className="absolute right-4 bottom-3"
          onClick={() => handle?.scrollToLatest()}
        >
          {below === "new" ? gt`↓ New output` : gt`↓ Latest`}
        </Button>
      ) : null}
      {find ? (
        <div
          role="search"
          className="absolute top-2 right-4 flex items-center gap-1 rounded-md border bg-popover p-1 shadow-sm"
        >
          <input
            ref={findInput}
            type="search"
            aria-label={gt`Find in terminal`}
            placeholder={gt`Find`}
            spellCheck={false}
            autoComplete="off"
            className="h-6 w-44 bg-transparent px-1.5 text-xs outline-none"
            defaultValue={find.query}
            onChange={(event) => runFind(event.currentTarget.value, 1, true)}
            onKeyDown={onFindKey}
          />
          <span aria-live="polite" className="min-w-14 text-muted-foreground text-xs tabular-nums">
            {find.query
              ? count === 0
                ? gt`No matches`
                : gt`${{ index: String(find.active + 1) }} of ${{ total: String(count) }}`
              : null}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Previous match (Shift+Enter)`}
            onClick={() => runFind(find.query, -1, false)}
          >
            <ChevronUpIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Next match (Enter)`}
            onClick={() => runFind(find.query, 1, false)}
          >
            <ChevronDownIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Close find (Esc)`}
            onClick={closeFind}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
