import { describe, expect, it } from "vite-plus/test";

import { isTypedInput, surfaceUsesMetaKey, terminalKeyAction } from "./keys";

const key = (
  key: string,
  mods: Partial<Record<"meta" | "ctrl" | "shift" | "alt", boolean>> = {},
) => ({
  type: "keydown",
  key,
  code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
  metaKey: mods.meta ?? false,
  ctrlKey: mods.ctrl ?? false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
});

describe("terminalKeyAction (B11)", () => {
  it("Shift+Esc closes on every platform; plain Esc is the terminal's", () => {
    expect(terminalKeyAction(key("Escape", { shift: true }), "MacIntel")).toBe("close");
    expect(terminalKeyAction(key("Escape", { shift: true }), "Win32")).toBe("close");
    expect(terminalKeyAction(key("Escape"), "MacIntel")).toBeNull();
  });

  it("Shift+Enter is a new line; Enter and modified Enter are the terminal's", () => {
    expect(terminalKeyAction(key("Enter", { shift: true }), "MacIntel")).toBe("newline");
    expect(terminalKeyAction(key("Enter"), "MacIntel")).toBeNull();
    expect(terminalKeyAction(key("Enter", { shift: true, ctrl: true }), "Linux x86_64")).toBeNull();
  });

  it("find and clear: ⌘ on macOS, Ctrl+Shift elsewhere", () => {
    expect(terminalKeyAction(key("f", { meta: true }), "MacIntel")).toBe("find");
    expect(terminalKeyAction(key("k", { meta: true }), "MacIntel")).toBe("clear");
    expect(terminalKeyAction(key("F", { ctrl: true, shift: true }), "Win32")).toBe("find");
    expect(terminalKeyAction(key("K", { ctrl: true, shift: true }), "Linux x86_64")).toBe("clear");
  });

  it("leaves the terminal's own keys alone: Ctrl+F, Ctrl+K, Ctrl+L, copy and paste", () => {
    expect(terminalKeyAction(key("f", { ctrl: true }), "MacIntel")).toBeNull();
    expect(terminalKeyAction(key("k", { ctrl: true }), "Win32")).toBeNull();
    expect(terminalKeyAction(key("l", { ctrl: true }), "MacIntel")).toBeNull();
    expect(terminalKeyAction(key("c", { meta: true }), "MacIntel")).toBeNull();
    expect(terminalKeyAction(key("v", { ctrl: true, shift: true }), "Win32")).toBeNull();
  });

  it("acts on keydown only", () => {
    expect(
      terminalKeyAction({ ...key("Escape", { shift: true }), type: "keyup" }, "MacIntel"),
    ).toBeNull();
  });
});

describe("surfaceUsesMetaKey (B11)", () => {
  const idle = { hasSelection: false, alternateScreen: false };
  const uses = (
    name: string,
    mods: Parameters<typeof key>[1] = {},
    surface: Partial<typeof idle> = {},
    platform = "MacIntel",
  ) => surfaceUsesMetaKey(key(name, { meta: true, ...mods }), { ...idle, ...surface }, platform);

  it("select all, paste, and copy only with a selection", () => {
    expect(uses("a")).toBe(true);
    expect(uses("v")).toBe(true);
    expect(uses("V", { shift: true })).toBe(true);
    expect(uses("c", {}, { hasSelection: true })).toBe(true);
    expect(uses("c")).toBe(false);
  });

  it("the jump to the top or bottom, except in a full-screen app, which would be sent the key", () => {
    expect(uses("Home", { shift: true })).toBe(true);
    expect(uses("End", { shift: true })).toBe(true);
    expect(uses("End", { shift: true }, { alternateScreen: true })).toBe(false);
    expect(uses("Home")).toBe(false);
  });

  it("no other key, none with Ctrl held too, and none with the Windows key", () => {
    for (const name of ["1", "y", "r", "Enter", "Backspace", "ArrowLeft"])
      expect(uses(name), name).toBe(false);
    for (const name of ["a", "v"]) {
      expect(uses(name, { ctrl: true }), name).toBe(false);
      expect(uses(name, {}, {}, "Win32"), name).toBe(false);
    }
    expect(uses("c", {}, { hasSelection: true }, "Linux x86_64")).toBe(false);
  });
});

describe("isTypedInput (B11)", () => {
  it("keys, pastes and text are typed", () => {
    for (const data of ["a", "\r", "\x1b", "\x1b\r", "\x1b[A", "\x1bOA", "\x1b[1;5C", "\x1b[13;2u"])
      expect(isTypedInput(data), JSON.stringify(data)).toBe(true);
    expect(isTypedInput("\x1b[200~\x1b[201~")).toBe(true);
  });

  it("mouse and focus reports are not", () => {
    for (const data of [
      "\x1b[<64;10;5M",
      "\x1b[<0;10;5m",
      "\x1b[<64;10;5M\x1b[<64;10;5M",
      "\x1b[32;10;5M",
      "\x1b[M !!",
      "\x1b[I",
      "\x1b[O",
    ])
      expect(isTypedInput(data), JSON.stringify(data)).toBe(false);
  });
});
