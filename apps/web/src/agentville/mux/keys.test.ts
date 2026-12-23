import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it } from "vite-plus/test";

import { resolveShortcutCommand } from "../../keybindings";
import { terminalKeyAction } from "../terminal/keys";
import { muxKeyAction } from "./keys";

const key = (
  key: string,
  code: string,
  mods: Partial<Record<"meta" | "ctrl" | "shift" | "alt", boolean>> = {},
) => ({
  key,
  code,
  metaKey: mods.meta ?? false,
  ctrlKey: mods.ctrl ?? false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
});

describe("muxKeyAction (B12, Ghostty's split keys)", () => {
  it("does nothing with one pane: every key stays the terminal's", () => {
    expect(
      muxKeyAction(key("ArrowLeft", "ArrowLeft", { meta: true, alt: true }), 1, "MacIntel"),
    ).toBeNull();
  });

  it("macOS: ⌘⌥-arrow, ⌘[ ⌘], ⌘⌃-arrow, ⌘⌃=, ⌘⇧W", () => {
    const mac = (k: ReturnType<typeof key>) => muxKeyAction(k, 2, "MacIntel");
    expect(mac(key("ArrowRight", "ArrowRight", { meta: true, alt: true }))).toEqual({
      kind: "goto",
      direction: "right",
    });
    expect(mac(key("[", "BracketLeft", { meta: true }))).toEqual({ kind: "cycle", step: -1 });
    expect(mac(key("]", "BracketRight", { meta: true }))).toEqual({ kind: "cycle", step: 1 });
    expect(mac(key("ArrowUp", "ArrowUp", { meta: true, ctrl: true }))).toEqual({
      kind: "nudge",
      direction: "up",
    });
    expect(mac(key("=", "Equal", { meta: true, ctrl: true }))).toEqual({ kind: "equalize" });
    expect(mac(key("W", "KeyW", { meta: true, shift: true }))).toEqual({ kind: "close" });
    expect(mac(key("ArrowRight", "ArrowRight", { alt: true }))).toBeNull();
    expect(mac(key("w", "KeyW", { meta: true }))).toBeNull();
  });

  it("elsewhere: Ctrl+Alt-arrow, Ctrl+Shift+[ ], Ctrl+Shift-arrow, Ctrl+Shift+=, Ctrl+Shift+W", () => {
    const pc = (k: ReturnType<typeof key>) => muxKeyAction(k, 3, "Linux x86_64");
    expect(pc(key("ArrowDown", "ArrowDown", { ctrl: true, alt: true }))).toEqual({
      kind: "goto",
      direction: "down",
    });
    expect(pc(key("{", "BracketLeft", { ctrl: true, shift: true }))).toEqual({
      kind: "cycle",
      step: -1,
    });
    expect(pc(key("ArrowLeft", "ArrowLeft", { ctrl: true, shift: true }))).toEqual({
      kind: "nudge",
      direction: "left",
    });
    expect(pc(key("+", "Equal", { ctrl: true, shift: true }))).toEqual({ kind: "equalize" });
    expect(pc(key("W", "KeyW", { ctrl: true, shift: true }))).toEqual({ kind: "close" });
    // Plain Ctrl+[ is Esc and Ctrl+W deletes a word: both stay the terminal's.
    expect(pc(key("[", "BracketLeft", { ctrl: true }))).toBeNull();
    expect(pc(key("w", "KeyW", { ctrl: true }))).toBeNull();
  });
});

/**
 * The app's default shortcuts while an engine terminal has the keyboard (`terminalFocus`), on the
 * keys a terminal cares about. `terminal.*` are a thread terminal's commands: the chat ignores them
 * from an engine terminal (`getTerminalFocusOwner` is "agentville"), so the PTY gets those keys.
 */
describe("app shortcuts with an engine terminal focused", () => {
  const command = (k: ReturnType<typeof key>, platform: string, terminalFocus = true) =>
    resolveShortcutCommand({ type: "keydown", ...k }, DEFAULT_RESOLVED_KEYBINDINGS, {
      platform,
      context: { terminalFocus, isDesktop: true, isWeb: false, editableFocus: true },
    });
  const inThreadTerminal = (found: string | null) => found === null || /^terminal\./.test(found);

  it("every default that excludes terminalFocus stays quiet, on both kinds of keyboard", () => {
    const excluded = new Set(
      DEFAULT_RESOLVED_KEYBINDINGS.filter(({ whenAst }) =>
        JSON.stringify(whenAst ?? null).includes(
          '{"type":"not","node":{"type":"identifier","name":"terminalFocus"}}',
        ),
      ),
    );
    expect(excluded.size).toBeGreaterThan(20);
    for (const platform of ["MacIntel", "Win32", "Linux x86_64"]) {
      const mac = platform === "MacIntel";
      for (const { shortcut, command: quiet } of excluded) {
        const pressed = key(shortcut.key, "", {
          meta: shortcut.metaKey || (shortcut.modKey && mac),
          ctrl: shortcut.ctrlKey || (shortcut.modKey && !mac),
          shift: shortcut.shiftKey,
          alt: shortcut.altKey,
        });
        expect(command(pressed, platform), `${platform} ${quiet}`).not.toBe(quiet);
      }
    }
  });

  it("macOS: ⌘[ and ⌘] navigate only outside a terminal", () => {
    const back = key("[", "BracketLeft", { meta: true });
    const forward = key("]", "BracketRight", { meta: true });
    expect(command(back, "MacIntel", false)).toBe("navigation.back");
    expect(command(forward, "MacIntel", false)).toBe("navigation.forward");
    expect(command(back, "MacIntel")).toBeNull();
    expect(command(forward, "MacIntel")).toBeNull();
  });

  it("Windows and Linux: the shell's Ctrl keys are not the app's", () => {
    for (const platform of ["Win32", "Linux x86_64"]) {
      // Esc, end-of-file, kill line, history, search, save, new, close, undo a line.
      for (const letter of ["[", "]", "d", "k", "p", "f", "s", "n", "w", "u", "z", "t"]) {
        const code = letter === "[" ? "BracketLeft" : letter === "]" ? "BracketRight" : "";
        const pressed = key(letter, code || `Key${letter.toUpperCase()}`, { ctrl: true });
        expect(inThreadTerminal(command(pressed, platform)), `${platform} Ctrl+${letter}`).toBe(
          true,
        );
      }
    }
  });

  it("the terminal's and the split keys collide with no app command but the thread keys", () => {
    const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
    const mac = [
      ...arrows.map((a) => key(a, a, { meta: true, alt: true })),
      ...arrows.map((a) => key(a, a, { meta: true, ctrl: true })),
      key("[", "BracketLeft", { meta: true }),
      key("]", "BracketRight", { meta: true }),
      key("=", "Equal", { meta: true, ctrl: true }),
      key("w", "KeyW", { meta: true, shift: true }),
      key("f", "KeyF", { meta: true }),
      key("k", "KeyK", { meta: true }),
    ];
    const pc = [
      ...arrows.map((a) => key(a, a, { ctrl: true, alt: true })),
      ...arrows.map((a) => key(a, a, { ctrl: true, shift: true })),
      key("+", "Equal", { ctrl: true, shift: true }),
      key("W", "KeyW", { ctrl: true, shift: true }),
      key("F", "KeyF", { ctrl: true, shift: true }),
      key("K", "KeyK", { ctrl: true, shift: true }),
    ];
    for (const [platform, keys] of [
      ["MacIntel", mac],
      ["Win32", pc],
      ["Linux x86_64", pc],
    ] as const) {
      for (const pressed of keys) {
        const label = `${platform} ${JSON.stringify(pressed)}`;
        const action = muxKeyAction(pressed, 2, platform) ?? terminalKeyAction(pressed, platform);
        expect(action, label).not.toBeNull();
        expect(command(pressed, platform), label).toBeNull();
      }
    }
    // Ctrl+Shift+[ and ] are also the app's previous and next thread, terminal focus or not. The
    // thread list yields them (`engineTerminalKeeps`; Sidebar.shortcuts.browser.test.tsx).
    expect(command(key("{", "BracketLeft", { ctrl: true, shift: true }), "Win32")).toBe(
      "thread.previous",
    );
    expect(command(key("}", "BracketRight", { ctrl: true, shift: true }), "Win32")).toBe(
      "thread.next",
    );
  });
});
