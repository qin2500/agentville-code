import { expect, it, vi } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";
import { type Canvas, centre, mount, settled, setup, shot, slow } from "./testing/mountVillage";

/** A real finger: the browser makes the click that ends a touch, or leaves it out, by itself. */
async function finger() {
  const enable = async (enabled: boolean) => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled, maxTouchPoints: 1 });
  };
  await enable(true);
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const lift = () => cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const press = (x: number, y: number) =>
    cdp().send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: frame.left + x, y: frame.top + y }],
    });
  return { press, lift, [Symbol.asyncDispose]: () => enable(false) };
}
const middle = (node: Element) => {
  const box = node.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};
const villager = (canvas: Canvas) => {
  const box = canvas.getBoundingClientRect();
  const at = centre(canvas, "errored");
  return { x: box.left + at.x, y: box.top + at.y };
};

it.each(["villager", "row"] as const)(
  "[parity:A6] [parity:C5] finding V121: lifting the finger after a long press on a %s chooses nothing",
  async (kind) => {
    setup();
    // So small that the menu lies under the finger wherever it was pressed.
    history.replaceState(history.state, "", "#agent=errored");
    await using view = await mount({
      panel: kind === "row" ? "docked" : "collapsed",
      width: 420,
      height: 640,
    });
    const canvas = await view.canvas();
    if (kind === "villager") {
      await vi.waitFor(() => expect(canvas.describe().camera.z).toBeGreaterThan(1), slow);
      await settled(canvas);
    }
    const row = () =>
      document.querySelector('#panel [data-agent-id="errored"], #panel [data-id="errored"]');
    if (kind === "row") await vi.waitFor(() => expect(row()).toBeTruthy(), slow);
    const at = kind === "row" ? middle(row()!) : villager(canvas);

    const clicks: string[] = [];
    const listener = new AbortController();
    document.addEventListener(
      "click",
      (event) => {
        const target = (event.target as Element).closest("button, dialog, canvas");
        clicks.push(target?.getAttribute("aria-label") ?? target?.textContent ?? "");
      },
      { signal: listener.signal },
    );
    await using touch = await finger();
    await touch.press(at.x, at.y);
    const item = () => document.querySelector("dialog[data-av-menu] [role=menuitem]");
    await vi.waitFor(() => expect(item()).toBeTruthy(), slow);
    expect(document.elementFromPoint(at.x, at.y)?.closest("dialog[data-av-menu]")).toBeTruthy();
    await shot("long-press-" + kind);
    await touch.lift();

    // The next tap is an ordinary one, and the first click to arrive.
    const close = middle(document.querySelector("dialog[data-av-menu] [aria-label=Close]")!);
    await touch.press(close.x, close.y);
    await touch.lift();
    await vi.waitFor(() => expect(document.querySelector("dialog[data-av-menu]")).toBeNull(), slow);
    listener.abort();
    expect(clicks).toEqual(["Close"]);
    setup();
  },
);
