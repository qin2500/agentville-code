import { describe, expect, it } from "vite-plus/test";

import { isTypedInput, terminalKeyAction } from "./keys";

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
