/**
 * An engine terminal on the page: its session and its Ghostty surface, in an element this handle
 * owns. Panes borrow the element (`mount`) and give it back (`unmount`), so switching away and back
 * keeps content, scroll position and selection, with no reset, replay or "Connecting…". Hidden, the
 * surface draws nothing (`setVisible(false)`) and its size never reaches the PTY.
 */
import { GhosttyTerminalSurface } from "@t3tools/terminal-ghostty/surface";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { terminalThemeFromApp } from "../../components/ThreadTerminalDrawer";
import { isElectron } from "../../env";
import { ensureLocalApi } from "../../localApi";
import { webGhosttyHost } from "../../terminal/ghostty/host";
import { muxKeyAction } from "../mux/keys";
import {
  CLEAR_VIEW,
  isModifierKey,
  isTypedInput,
  NEWLINE_INPUT,
  surfaceUsesMetaKey,
  terminalKeyAction,
} from "./keys";
import { TerminalSession, type TerminalGrid } from "./session";
import type { TerminalTransport } from "./transport";

/** What the pane showing a handle wants to hear. Set on mount, cleared on unmount. */
export interface TerminalPaneCallbacks {
  /** Shift+Esc. */
  readonly onClose?: () => void;
  /** ⌘F / Ctrl+Shift+F. */
  readonly onFind?: () => void;
  /**
   * Called first for every key the terminal gets. Return true when the pane handled it (a split
   * shortcut, say): the terminal then ignores the key.
   */
  readonly onKey?: (event: KeyboardEvent) => boolean;
}

export interface TerminalHandleOptions {
  readonly agentId: string;
  readonly transport: TerminalTransport;
  readonly openLink?: (url: string) => void;
  /** Font size in CSS pixels. */
  readonly fontSize?: number;
}

/** What a scrolled-back view hides: the latest lines, or output that came in since. */
export type TerminalBelow = "latest" | "new" | null;

const DOUBLE_CLICK_MS = 500;
const isWebLink = (text: string) => /^https?:\/\//i.test(text);
/** In the desktop app a terminal link opens in the browser panel; in a web page, in a new tab. */
export const openTerminalLink = (url: string, desktop: boolean = isElectron) => {
  if (desktop && window.vaBrowser?.open(url, { from: "terminal" })) return;
  void ensureLocalApi()
    .shell.openExternal(url)
    .catch(() => {});
};

export class TerminalHandle {
  readonly agentId: string;
  readonly session: TerminalSession;
  /** The surface's mount. A pane appends it where the terminal should show. */
  readonly element: HTMLDivElement;
  private surface: GhosttyTerminalSurface | null = null;
  private creating: Promise<GhosttyTerminalSurface | null> | null = null;
  private callbacks: TerminalPaneCallbacks = {};
  private readonly openLink: (url: string) => void;
  private readonly fontSize: number;
  private shown = false;
  private disposed = false;
  private started = false;
  private wantsFocus = false;
  private pendingLink: { text: string; at: number } | null = null;
  private below: TerminalBelow = null;
  private readonly belowListeners = new Set<() => void>();
  private readonly stopListening: Array<() => void> = [];

  constructor(options: TerminalHandleOptions) {
    this.agentId = options.agentId;
    this.openLink = options.openLink ?? openTerminalLink;
    this.fontSize = options.fontSize ?? 13;
    this.session = new TerminalSession({ agentId: options.agentId, transport: options.transport });
    this.element = document.createElement("div");
    this.element.className = "relative size-full overflow-hidden";
    this.element.dataset.agentvilleTerminal = options.agentId;
    // A link opens on a double-click, or at once with ⌘ (Ctrl elsewhere); a plain click selects.
    const onDoubleClick = () => {
      const pending = this.pendingLink;
      this.pendingLink = null;
      if (pending && performance.now() - pending.at <= DOUBLE_CLICK_MS) this.openLink(pending.text);
    };
    this.element.addEventListener("dblclick", onDoubleClick);
    this.stopListening.push(() => this.element.removeEventListener("dblclick", onDoubleClick));
    this.session.bindSink({
      reset: (data, grid) => this.drawSnapshot(data, grid),
      write: (data) => {
        this.surface?.write(data);
        this.updateBelow(true);
      },
    });
  }

  get isShown(): boolean {
    return this.shown;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** The surface, once loaded (tests and find). */
  get terminal(): GhosttyTerminalSurface | null {
    return this.surface;
  }

  readonly getBelow = (): TerminalBelow => this.below;

  readonly subscribeBelow = (listener: () => void): (() => void) => {
    this.belowListeners.add(listener);
    return () => this.belowListeners.delete(listener);
  };

  private updateBelow(output = false) {
    const surface = this.surface;
    const next =
      !surface || surface.isAtBottom() ? null : output || this.below === "new" ? "new" : "latest";
    if (next === this.below) return;
    this.below = next;
    for (const listener of this.belowListeners) listener();
  }

  /** Back to the latest line, with the keyboard. */
  scrollToLatest(): void {
    this.surface?.scrollToBottom();
    this.updateBelow();
    this.focus();
  }

  /** Show it in `container`. The first show loads the surface and starts the session. */
  mount(container: HTMLElement, callbacks: TerminalPaneCallbacks = {}): void {
    if (this.disposed) return;
    this.callbacks = callbacks;
    if (this.element.parentElement !== container) container.append(this.element);
    this.shown = true;
    if (this.surface) this.show(this.surface);
    else
      void this.ensureSurface().then((surface) => {
        if (surface && this.shown && !this.disposed) this.show(surface);
      });
  }

  private show(surface: GhosttyTerminalSurface) {
    surface.setVisible(true);
    this.session.setVisible(true);
    // Draw what arrived while it was hidden, at its pane's size, and have the app redraw at it.
    surface.resendSize();
    this.session.repaint();
    if (this.wantsFocus) surface.focus();
    this.wantsFocus = false;
    if (!this.started) {
      this.started = true;
      void this.session.start();
    }
  }

  /** Hide it: the PTY and the socket stay; nothing is drawn or measured until it shows again. */
  unmount(): void {
    if (!this.shown) return;
    this.shown = false;
    this.wantsFocus = false;
    this.callbacks = {};
    this.surface?.setVisible(false);
    this.session.setVisible(false);
    this.element.remove();
  }

  /** Give it the keyboard, now or as soon as it is drawn. */
  focus(): void {
    if (this.surface && this.shown) this.surface.focus();
    else this.wantsFocus = true;
  }

  /** "Start again" / "Try again": a fresh start, as opening it does. */
  restart(): void {
    this.started = true;
    void this.session.start();
  }

  /** ⌘K: clear the screen and scrollback on this page; the app repaints on the empty screen. */
  clearView(): void {
    if (!this.surface) return;
    this.surface.write(CLEAR_VIEW);
    this.surface.clearSelection();
    this.session.repaint();
  }

  private drawSnapshot(data: string, grid: TerminalGrid) {
    const surface = this.surface;
    if (!surface) return;
    // Draw the snapshot at the size it was taken; then it reflows to ours.
    surface.setSharedGrid(grid);
    surface.resetAndWrite(data);
    surface.setSharedGrid(null);
  }

  private ensureSurface(): Promise<GhosttyTerminalSurface | null> {
    if (this.surface) return Promise.resolve(this.surface);
    this.creating ??= GhosttyTerminalSurface.create(this.element, {
      host: webGhosttyHost,
      theme: terminalThemeFromApp(this.element),
      font: { size: this.fontSize },
      visible: this.shown,
      onData: (data) => this.input(data),
      onBinary: (data) => this.session.passthrough(data),
      onReply: (data) => this.session.passthrough(data),
      onResize: (cols, rows) => this.session.setSize(cols, rows),
      onSelectionChange: () => {},
      beforeKey: (event) => this.beforeKey(event),
      canActivateLink: isWebLink,
      onLinkActivate: (text, event) => this.activateLink(text, event),
      onContextMenu: (event) => event.preventDefault(),
    }).then(
      (surface) => {
        if (this.disposed) {
          surface.dispose();
          return null;
        }
        this.surface = surface;
        // Its scrollbar is the only thing that says the view has moved.
        const scrolled = new MutationObserver(() => this.updateBelow());
        scrolled.observe(surface.scrollbar, { attributes: true });
        this.stopListening.push(() => scrolled.disconnect());
        return surface;
      },
      () => null,
    );
    return this.creating;
  }

  /** Typing shows what is typed: a view scrolled back jumps to the bottom, as in any terminal. */
  private input(data: string) {
    const surface = this.surface;
    if (surface && isTypedInput(data) && !surface.isAtBottom()) surface.scrollToBottom();
    this.session.input(data);
  }

  private beforeKey(event: KeyboardEvent): boolean {
    if (this.callbacks.onKey?.(event)) {
      event.preventDefault();
      event.stopPropagation();
      return false;
    }
    const action = terminalKeyAction(event);
    if (action === null) return !event.metaKey || this.metaKey(event);
    event.preventDefault();
    event.stopPropagation();
    if (action === "close") this.callbacks.onClose?.();
    else if (action === "newline") this.input(NEWLINE_INPUT);
    else if (action === "find") this.callbacks.onFind?.();
    else this.clearView();
    return false;
  }

  /**
   * Nothing pressed with ⌘ or the Windows key reaches the session, as in any terminal: true only
   * when the surface acts on the key itself. The app's shortcuts stay out of a terminal; the
   * browser's own and the app menu's (⌘R, ⌘W, ⌘Q) still work.
   */
  private metaKey(event: KeyboardEvent): boolean {
    const surface = this.surface;
    // A composition is the text field's: the surface leaves its keys alone.
    if (!surface || event.isComposing || event.keyCode === 229) return true;
    const state = {
      hasSelection: surface.hasSelection(),
      alternateScreen: surface.isAlternateScreen(),
    };
    if (surfaceUsesMetaKey(event, state)) return true;
    if (isModifierKey(event)) return false;
    event.stopPropagation();
    // Off macOS the text field would take the letter. A split key is ours even with one pane: ⌘[
    // would leave the page.
    if (!isMacPlatform(navigator.platform) || muxKeyAction(event, 2)) event.preventDefault();
    return false;
  }

  private activateLink(text: string, event: MouseEvent) {
    if (!isWebLink(text)) return;
    const mac = isMacPlatform(navigator.platform);
    if (mac ? event.metaKey : event.ctrlKey) {
      this.pendingLink = null;
      this.openLink(text);
      return;
    }
    this.pendingLink = { text, at: performance.now() };
  }

  /** Close the socket and drop the surface; the PTY keeps running on the engine. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unmount();
    for (const stop of this.stopListening) stop();
    this.session.dispose();
    this.surface?.dispose();
    this.surface = null;
  }
}
