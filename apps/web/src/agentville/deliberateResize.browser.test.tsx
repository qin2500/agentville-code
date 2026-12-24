/** Many a button keeps its distance to the window's right or lower edge, so a resize moves it. */
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../test/render";
import { clickAt, middle, opened, passes, until } from "./clicks.fixture";
import { Deliberate } from "./deliberate";
import { GatewayHost } from "./gateway/GatewayHost";
import { mockEngine, outgoing } from "./gateway/mockEngine.fixture";
import { usePopup } from "./gateway/popup";
import { useLaunch } from "./launch/actions";
import LaunchDialog from "./launch/LaunchDialog";
import { replaySnapshot } from "./village/replay.fixture";
import "../index.css";

type Size = readonly [width: number, height: number];
const SMALL: Size = [1000, 600];
const LARGE: Size = [1240, 820];
const WAYS: readonly (readonly [way: string, from: Size, to: Size])[] = [
  ["grown", SMALL, LARGE],
  ["wider", [1000, 820], LARGE],
  ["taller", [1240, 600], LARGE],
  ["shrunk", LARGE, SMALL],
];
/** After the resize, and whether a click counts by then. */
const CLICKS = [
  [0, false],
  [250, false],
  [450, false],
  [600, true],
] as const;

const button = (name: string) => page.getByRole("button", { name }).element();

/**
 * Long enough for a click to count, and in several frames: a button that has just come still has its
 * first look around ahead of it, and that one would find the move by chance.
 */
async function rests() {
  for (let frame = 0; frame < 10; frame++) await passes(60);
}

/** Returns once the page has been told. */
async function resized(change: () => unknown, view: Window = window) {
  const told = new Promise((resolve) => view.addEventListener("resize", resolve, { once: true }));
  await change();
  await told;
}
/** Resizes the window and clicks `name` where that has brought it. */
async function clickAfter(name: string, to: Size, wait: number) {
  const before = middle(button(name));
  await resized(() => page.viewport(...to));
  await passes(wait);
  const at = middle(button(name));
  expect(at).not.toEqual(before);
  expect(clickAt(at)?.textContent).toBe(name);
  await passes(0);
}

async function message(size: Size) {
  await page.viewport(...size);
  // Stores outlive a test's page.
  usePopup.setState({ decided: [], collapsed: false, settings: false });
  const engine = mockEngine({ outbox: [outgoing("a", 900)] });
  const screen = await render(<GatewayHost />);
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Approve and send" })).toBeVisible();
  await rests();
  return {
    ...engine,
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      engine[Symbol.dispose]();
    },
  };
}

describe.each(WAYS)("a message in a window that is %s", (_, from, to) => {
  describe.each([
    ["Approve and send", "approve a"],
    ["Reject", "reject a"],
  ])("%s", (name, decision) => {
    it.each(CLICKS)("[parity:H4] a first click after %i ms counts: %s", async (wait, counts) => {
      await using engine = await message(from);
      await clickAfter(name, to, wait);
      expect(engine.decisions).toEqual(counts ? [decision] : []);
    });
  });

  it.each([0, 600])("[parity:H4] a first click on Hold after %i ms counts", async (wait) => {
    await using engine = await message(from);
    await clickAfter("Hold", to, wait);
    expect(engine.decisions).toEqual(["hold a"]);
  });
});

/** This one is in the middle of the window, so it moves half as far as the edges do. */
it.each(
  WAYS.flatMap(([way, ...sizes]) => CLICKS.map((click) => [way, ...click, ...sizes] as const)),
)(
  "[parity:B3] Stop job in a window that is %s: a first click after %i ms counts: %s",
  async (_, wait, counts, from, to) => {
    await page.viewport(...from);
    // Stores outlive a test's page.
    useLaunch.setState({ request: null });
    const base = replaySnapshot();
    const agent = { ...base.agents[0]!, harness: "claude-code", kind: "job", jobId: "deadbee0" };
    using _engine = mockEngine({}, 200, {
      agents: { agents: [agent] },
      "act/preview": {
        text: "",
        sent: "",
        command: "claude stop",
        cwd: "/",
        provider: "claude",
        confirm: "ok",
        blocked: "",
      },
      "act/run": { ok: true, name: "", jobId: "deadbee0" },
    });
    const runs = () =>
      vi.mocked(window.fetch).mock.calls.filter(([url]) => String(url).endsWith("/act/run")).length;
    await using _screen = await render(<LaunchDialog />);
    useLaunch.setState({ request: { kind: "stop", agent: agent as never } });
    await expect.element(page.getByRole("button", { name: "Stop job" })).toBeEnabled();
    await opened();
    await rests();
    await clickAfter("Stop job", to, wait);
    expect(runs()).toBe(counts ? 1 : 0);
  },
);

/** A chat's own window: another document, whose window alone is resized. */
async function ownWindow() {
  const frame = document.createElement("iframe");
  const size = (width: number, height: number) =>
    void (frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0`);
  size(300, 200);
  document.body.append(frame);
  const { contentDocument: doc, contentWindow: view } = frame;
  const listen = vi.spyOn(view!, "addEventListener");
  const act = vi.fn();
  const names = ["one", "two", "three"];
  const screen = await render(
    createPortal(
      <div style={{ position: "fixed", right: 10, bottom: 10 }}>
        {names.map((name) => (
          <Deliberate key={name} act={name}>
            <button type="button" onClick={() => act(name)}>
              {name}
            </button>
          </Deliberate>
        ))}
      </div>,
      doc!.body,
    ),
  );
  await until(() => doc!.querySelectorAll("button").length === names.length);
  return {
    act,
    screen,
    buttons: [...doc!.querySelectorAll("button")],
    /** How many listeners the window has for its resize. */
    listeners: () => listen.mock.calls.filter(([type]) => type === "resize").length,
    resize: (width: number, height: number) => resized(() => size(width, height), view!),
    click(target: Element) {
      const { x, y } = middle(target);
      expect(doc!.elementFromPoint(x, y)).toBe(target);
      target.dispatchEvent(
        new MouseEvent("click", { bubbles: true, detail: 1, clientX: x, clientY: y }),
      );
    },
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      frame.remove();
    },
  };
}

it.each(CLICKS)(
  "in a chat's own window that is grown, a first click after %i ms counts: %s",
  async (wait, counts) => {
    using _timers = fakeTimers();
    await using own = await ownWindow();
    await rests();
    await own.resize(500, 400);
    await passes(wait);
    own.click(own.buttons[1]!);
    expect(own.act.mock.calls).toEqual(counts ? [["two"]] : []);
  },
);

it("a window is listened to once for all its buttons, and those that are gone are left alone", async () => {
  using _timers = fakeTimers();
  await using own = await ownWindow();
  await rests();
  await own.resize(500, 400);
  await rests();
  // The other one is this file's own, in `resized`.
  expect(own.listeners()).toBe(2);
  const measured = own.buttons.map((element) => vi.spyOn(element, "getBoundingClientRect"));
  await own.resize(300, 200);
  await passes(0);
  for (const spy of measured) expect(spy).toHaveBeenCalled();
  await own.screen.unmount();
  for (const spy of measured) spy.mockClear();
  await own.resize(500, 400);
  await passes(0);
  for (const spy of measured) expect(spy).not.toHaveBeenCalled();
});

it.each(CLICKS)(
  "a scroll of a box around it is a move too: a first click after %i ms counts: %s",
  async (wait, counts) => {
    using _timers = fakeTimers();
    const act = vi.fn();
    await using _screen = await render(
      <div className="h-60 overflow-auto" data-outer="">
        <div className="h-40 overflow-auto">
          <div className="h-30" />
          <Deliberate act="go">
            <button type="button" className="h-6" onClick={act}>
              Go
            </button>
          </Deliberate>
          <div className="h-300" />
        </div>
        <div className="h-300" />
      </div>,
    );
    await rests();
    document.querySelector("[data-outer]")!.scrollTop = 40;
    await passes(wait);
    expect(clickAt(middle(button("Go")))?.textContent).toBe("Go");
    expect(act).toHaveBeenCalledTimes(counts ? 1 : 0);
  },
);
