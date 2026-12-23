import { describe, expect, it } from "vite-plus/test";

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
