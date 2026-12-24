/**
 * The engine terminal in a real browser, drawn by the Ghostty surface: the B11 key matrix (ports
 * of Agentville's `e2e/term.spec.mjs` and `e2e/term-feel.spec.mjs` key checks), the snapshot draw
 * and the live set. The engine is an in-page fake that echoes; `session.engine.test.ts` covers the
 * real engine.
 */
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { EngineTerminalPane } from "./EngineTerminalPane";
import type { TerminalHandle } from "./handle";
import { configureTerminals, keptTerminals, resetTerminals } from "./registry";
import { MuxStage } from "../mux/MuxStage";
import { resetMux } from "../mux/store";
import { openAgentTerminal } from "./store";
import { createFakeEngine, type FakeEngine } from "./testing/fakeEngine";
import "../../index.css";

const mac = isMacPlatform(navigator.platform);
/** ⌘<key> on macOS, Ctrl+Shift+<key> elsewhere. */
const primary = (key: string) =>
  mac ? `{Meta>}${key}{/Meta}` : `{Control>}{Shift>}${key}{/Shift}{/Control}`;

/** A fake engine wired into the terminal registry for one test. */
function engineFixture() {
  const fake = createFakeEngine();
  const opened: string[] = [];
  configureTerminals({ transport: fake.transport, openLink: (url) => opened.push(url) });
  return {
    fake,
    opened,
    [Symbol.dispose]: () => {
      resetMux();
      resetTerminals();
    },
  };
}

/** Every row of the terminal (screen and scrollback), as text. */
function screenText(handle: TerminalHandle): string {
  const terminal = handle.terminal!;
  terminal.selectAll();
  const text = terminal.getSelection();
  terminal.clearSelection();
  return text;
}

async function mountPane(
  fake: FakeEngine,
  agentId = "claude-code:job",
  onClose: () => void = () => {},
) {
  let handle: TerminalHandle | null = null;
  const container = document.createElement("div");
  container.style.cssText = "width: 900px; height: 500px; display: flex;";
  const screen = await render(
    <EngineTerminalPane
      agentId={agentId}
      name="DB Lead"
      focused
      onClose={onClose}
      onHandle={(next) => (handle = next)}
    />,
    { container, router: false },
  );
  await vi.waitFor(
    () => {
      expect(handle?.terminal).toBeTruthy();
      expect(handle!.session.getState().live).toBe(true);
    },
    { timeout: 5000 },
  );
  await vi.waitFor(() => expect(document.activeElement).toBe(handle!.terminal!.input));
  return {
    screen,
    handle: handle! as TerminalHandle,
    socket: () => fake.socket(agentId)!,
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
  };
}

it("draws the engine's snapshot, sends keys, and keeps Esc and Shift+Enter for the PTY", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = () => "earlier output\r\nfake-claude> ";
  await using pane = await mountPane(fake);
  const { handle, socket } = pane;
  expect(screenText(handle)).toContain("earlier output");
  // A repaint at our size follows the snapshot.
  await vi.waitFor(() => expect(socket().resizes.some((frame) => frame.repaint)).toBe(true));
  await userEvent.keyboard("one");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  await userEvent.keyboard("two{Enter}");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(socket().typed.join("")).toBe("one\x1b\rtwo\r\x1b"));
  await vi.waitFor(() => expect(screenText(handle)).toContain("one"));
});

it("Shift+Esc closes; nothing is sent and the session is not stopped", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  const onClose = vi.fn();
  await using pane = await mountPane(fake, "claude-code:job", onClose);
  await userEvent.keyboard("{Shift>}{Escape}{/Shift}");
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(pane.socket().typed).toEqual([]);
  expect(fake.stops).toEqual([]);
});

it("find: the primary key opens it with the selection's matches; Esc gives the keyboard back", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = () => "alpha beta\r\nbeta gamma\r\nfake-claude> ";
  await using pane = await mountPane(fake);
  await userEvent.keyboard(primary("f"));
  const input = pane.screen.container.querySelector<HTMLInputElement>('input[type="search"]')!;
  await vi.waitFor(() => expect(document.activeElement).toBe(input));
  await userEvent.keyboard("beta");
  await vi.waitFor(() => expect(pane.screen.container.textContent).toContain("1 of 2"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(pane.screen.container.textContent).toContain("2 of 2"));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.activeElement).toBe(pane.handle.terminal!.input));
  expect(pane.screen.container.querySelector('input[type="search"]')).toBeNull();
  expect(pane.socket().typed).toEqual([]);
});

it("clear: the primary K clears the view here, types nothing, and asks the app to repaint", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = () => "old line 1\r\nold line 2\r\nfake-claude> ";
  await using pane = await mountPane(fake);
  const repaints = () => pane.socket().resizes.filter((frame) => frame.repaint).length;
  await vi.waitFor(() => expect(repaints()).toBe(1));
  await userEvent.keyboard(primary("k"));
  expect(screenText(pane.handle)).not.toContain("old line");
  expect(pane.socket().typed).toEqual([]);
  expect(repaints()).toBe(2);
});

it("copy a selection, and paste bracketed when the app asked for it", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = () => "copy me\r\n\x1b[?2004hfake-claude> ";
  await using pane = await mountPane(fake);
  // ⌘C goes through navigator.clipboard; Ctrl+Shift+C runs the copy command and fills the copy
  // event's clipboardData. Each shortcut is checked on every host by setting the platform.
  using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const copyEvents: string[] = [];
  const onCopy = (event: ClipboardEvent) =>
    copyEvents.push(event.clipboardData?.getData("text/plain") ?? "");
  document.addEventListener("copy", onCopy);
  const copied = () => [...writeText.mock.calls.map((call) => String(call[0])), ...copyEvents];
  try {
    for (const [platform, keys] of [
      ["MacIntel", "{Meta>}c{/Meta}"],
      ["Linux x86_64", "{Control>}{Shift>}c{/Shift}{/Control}"],
    ] as const) {
      using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      writeText.mockClear();
      copyEvents.length = 0;
      pane.handle.terminal!.selectAll();
      await userEvent.keyboard(keys);
      await vi.waitFor(() => expect(copied().join("\n"), platform).toContain("copy me"));
    }
  } finally {
    document.removeEventListener("copy", onCopy);
  }
  expect(pane.socket().typed).toEqual([]); // with a selection the key copies, it is not sent
  const data = new DataTransfer();
  data.setData("text/plain", "pasted");
  pane.handle.terminal!.input.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
  );
  await vi.waitFor(() => expect(pane.socket().typed).toContain("\x1b[200~pasted\x1b[201~"));
});

it.each(["MacIntel", "Win32", "Linux x86_64"])(
  "[parity:B11] on %s nothing typed with Cmd or the Windows key reaches the session",
  async (platform) => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    using engine = engineFixture();
    const { fake } = engine;
    // Once at a shell's prompt, once in a full-screen app that asks the Kitty keyboard for
    // everything (releases and modifiers too).
    for (const [agentId, screen] of [
      ["shell", "$ "],
      ["app", "\x1b[?1049h\x1b[>31u> "],
    ] as const) {
      fake.snapshot = () => screen;
      await using pane = await mountPane(fake, agentId);
      const typed = () => pane.socket().typed.join("");
      await userEvent.keyboard("ok");
      await vi.waitFor(() => expect(typed()).toMatch(/k|107;/));
      const ok = typed();
      const pressed: KeyboardEvent[] = [];
      const heard: string[] = [];
      using listeners = new DisposableStack();
      const listening = new AbortController();
      listeners.defer(() => listening.abort());
      const { signal } = listening;
      window.addEventListener("keydown", (event) => pressed.push(event), { capture: true, signal });
      // Where the app's own shortcuts listen.
      window.addEventListener("keydown", (event) => heard.push(event.key), { signal });
      for (const key of ["1", "y", "p", "s", "u", "z", "[[", "]", "{Enter}", "{Backspace}"])
        await userEvent.keyboard(`{Meta>}${key}{/Meta}`);
      for (const key of ["F", "O", "C", "{ArrowRight}"])
        await userEvent.keyboard(`{Meta>}{Shift>}${key}{/Shift}{/Meta}`);
      await userEvent.keyboard("ok");
      await vi.waitFor(() => expect(typed().length).toBeGreaterThanOrEqual(ok.length * 2));
      expect(typed()).toBe(ok + ok);
      // Held on its own, the key still shows the app's shortcut hints.
      expect(new Set(heard.filter((key) => key !== "o" && key !== "k"))).toEqual(
        new Set(["Meta", "Shift"]),
      );
      const kept = (key: string) =>
        pressed.find((event) => event.metaKey && event.key === key)!.defaultPrevented;
      // Outside macOS the browser would put the letter in the text field. On macOS it does not,
      // and Cmd+R, Cmd+W and Cmd+Q stay the browser's or the app menu's; Cmd+[ would leave.
      expect(kept("y")).toBe(platform !== "MacIntel");
      expect(kept("[")).toBe(true);
    }
  },
);

it("[parity:B11] Ctrl keys, Option letters, AltGr and accents still reach the session", async () => {
  using engine = engineFixture();
  await using pane = await mountPane(engine.fake);
  const { input } = pane.handle.terminal!;
  const typed = () => pane.socket().typed.join("");
  const press = (key: string, code: string, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", {
      key,
      code,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    input.dispatchEvent(event);
    return event;
  };
  using platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  await userEvent.keyboard("{Control>}y{/Control}{Control>}l{/Control}");
  press("ø", "KeyO", { altKey: true });
  // Option+E, then E: a composition.
  press("Dead", "KeyE", { altKey: true, keyCode: 229 });
  input.dispatchEvent(new CompositionEvent("compositionstart", { data: "´" }));
  input.dispatchEvent(new CompositionEvent("compositionend", { data: "é" }));
  await vi.waitFor(() => expect(typed()).toBe("\x19\x0cøé"));
  platform.mockReturnValue("Win32");
  // AltGr+Q on a German keyboard: the browser inserts the character.
  const at = press("@", "KeyQ", { ctrlKey: true, altKey: true, modifierAltGraph: true });
  expect(at.defaultPrevented).toBe(false);
  document.execCommand("insertText", false, "@");
  await vi.waitFor(() => expect(typed()).toBe("\x19\x0cøé@"));
});

it("links: a double-click or the primary-modifier click opens them; a plain click does not", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = () => "https://example.com/docs\r\nfake-claude> ";
  await using pane = await mountPane(fake);
  const canvas = pane.handle.terminal!.canvas;
  const box = canvas.getBoundingClientRect();
  const position = { x: 4 + 30, y: 4 + 8 };
  await userEvent.click(canvas, { position });
  expect(engine.opened).toEqual([]);
  await userEvent.dblClick(canvas, { position });
  await vi.waitFor(() => expect(engine.opened).toEqual(["https://example.com/docs"]));
  await userEvent.click(canvas, { position, modifiers: [mac ? "Meta" : "Control"] });
  await vi.waitFor(() => expect(engine.opened).toHaveLength(2));
  expect(box.width).toBeGreaterThan(0);
});

it("mouse tracking: the wheel reaches an app that asked for SGR reports", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = () => "\x1b[?1049h\x1b[?1000h\x1b[?1006hFULLSCREEN";
  await using pane = await mountPane(fake);
  const canvas = pane.handle.terminal!.canvas;
  const box = canvas.getBoundingClientRect();
  canvas.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: -120,
      clientX: box.left + 40,
      clientY: box.top + 40,
      bubbles: true,
      cancelable: true,
    }),
  );
  await vi.waitFor(() =>
    expect(pane.socket().typed.some((data) => /^\x1b\[<64;\d+;\d+M/.test(data))).toBe(true),
  );
});

it("[parity:B11] typing in a scrolled-back view jumps to the bottom; reports and replies do not", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  const lines = Array.from({ length: 120 }, (_, i) => `line ${i}`).join("\r\n");
  // Mouse reports (SGR) and focus reports on, in the normal screen, which has the scrollback.
  fake.snapshot = () => `${lines}\r\n\x1b[?1000h\x1b[?1006h\x1b[?1004hfake-claude> `;
  await using pane = await mountPane(fake);
  const terminal = pane.handle.terminal!;
  const typed = () => pane.socket().typed;
  const scrollBack = async () => {
    await userEvent.keyboard("{Shift>}{PageUp}{/Shift}");
    expect(terminal.isAtBottom()).toBe(false);
  };
  await vi.waitFor(() => expect(terminal.isAtBottom()).toBe(true));

  await scrollBack();
  await userEvent.click(terminal.canvas, { position: { x: 40, y: 40 } });
  await vi.waitFor(() => expect(typed().some((data) => data.startsWith("\x1b[<0;"))).toBe(true));
  terminal.input.blur();
  terminal.focus();
  await vi.waitFor(() => expect(typed()).toContain("\x1b[I"));
  pane.socket().output("\x1b[6n"); // the app asks where the cursor is; the terminal answers
  await vi.waitFor(() => expect(typed().some((data) => /^\x1b\[\d+;\d+R$/.test(data))).toBe(true));
  expect(terminal.isAtBottom()).toBe(false);

  await userEvent.keyboard("x");
  expect(terminal.isAtBottom()).toBe(true);
  expect(typed()).toContain("x");
  await scrollBack();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  expect(terminal.isAtBottom()).toBe(true);
  await scrollBack();
  const data = new DataTransfer();
  data.setData("text/plain", "pasted");
  terminal.input.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
  );
  expect(terminal.isAtBottom()).toBe(true);
});

it("[parity:B11] offers the way back down while scrolled up, and says when there is new output", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = () => Array.from({ length: 120 }, (_, i) => `line ${i}`).join("\r\n");
  await using pane = await mountPane(fake);
  const terminal = pane.handle.terminal!;
  const down = page.getByRole("button", { name: /^↓/ });
  await vi.waitFor(() => expect(terminal.isAtBottom()).toBe(true));
  await expect.element(down).not.toBeInTheDocument();
  await userEvent.keyboard("{Shift>}{PageUp}{/Shift}");
  await expect.element(down).toHaveTextContent("↓ Latest");
  pane.socket().output("\r\none more line");
  await expect.element(down).toHaveTextContent("↓ New output");
  await down.click();
  await expect.element(down).not.toBeInTheDocument();
  expect(terminal.isAtBottom()).toBe(true);
  expect(document.activeElement).toBe(terminal.input);
});

it("switching away and back keeps the terminal live: no second attach, same content", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  fake.snapshot = (agentId) => `${agentId} screen\r\n`;
  {
    await using first = await mountPane(fake, "claude-code:a");
    await userEvent.keyboard("kept{Enter}");
    await vi.waitFor(() => expect(screenText(first.handle)).toContain("kept"));
  }
  {
    await using _second = await mountPane(fake, "claude-code:b");
  }
  await using again = await mountPane(fake, "claude-code:a");
  expect(fake.opens.filter((open) => open.agentId === "claude-code:a")).toHaveLength(1);
  expect(screenText(again.handle)).toContain("kept");
  expect(keptTerminals()).toEqual(["claude-code:b", "claude-code:a"]);
});

it("the stage shows the state: reconnecting, and that typed keys were not sent", async () => {
  using engine = engineFixture();
  const { fake } = engine;
  const container = document.createElement("div");
  container.style.cssText = "width: 900px; height: 600px; display: flex; flex-direction: column;";
  await using screen = await render(<MuxStage />, { container, router: false });
  openAgentTerminal("claude-code:job", "DB Lead");
  await vi.waitFor(() => expect(screen.container.textContent).toContain("Attached"), {
    timeout: 5000,
  });
  expect(screen.container.querySelector("h2")?.textContent).toBe("DB Lead");
  fake.refuse = { _tag: "Refused", status: 503, error: null };
  fake.socket("claude-code:job")!.drop();
  await vi.waitFor(() => expect(screen.container.textContent).toContain("Reconnecting…"));
  await userEvent.keyboard("lost");
  await vi.waitFor(() =>
    expect(screen.container.textContent).toContain(
      "Reconnecting: what you just typed was not sent. Typing works again in a moment.",
    ),
  );
  fake.refuse = null;
  await vi.waitFor(() => expect(screen.container.textContent).toContain("Attached"), {
    timeout: 5000,
  });
  expect(fake.socket("claude-code:job")!.typed).toEqual([]);
  await userEvent.keyboard("found");
  await vi.waitFor(() => expect(fake.socket("claude-code:job")!.typed.join("")).toBe("found"));
});
