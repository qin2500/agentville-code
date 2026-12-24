import { expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";
import { usePanelStore } from "../panel/panelStore";
import { mount, settled, setup, slow } from "../village/testing/mountVillage";

/** The parts of the village page with a width of their own, and the edge that a drag moves. */
const parts = [
  {
    name: "list",
    key: "va.panelW",
    panel: "docked",
    toggle: null,
    box: "#panel",
    edge: "right",
    limits: [320, 924],
  },
  {
    name: "peek",
    key: "va.peekW",
    panel: "full",
    toggle: "Peek at the village",
    box: "[data-village-peek]",
    edge: "left",
    limits: [260, 710],
  },
  {
    name: "browser panel",
    key: "agentville.browser.width",
    panel: "docked",
    toggle: /^Browser/,
    box: "aside[aria-label=Browser]",
    edge: "left",
    limits: [300, 604],
  },
] as const;

type Part = (typeof parts)[number];

/** A fresh browser, or one where a wider window was given this width. */
function start({ key }: Part, saved: number | null) {
  setup();
  if (saved) localStorage.setItem(key, String(saved));
  // The list's store read its width when the page loaded.
  usePanelStore.setState({ panelWidth: key === "va.panelW" ? saved : null });
}

async function open({ name, panel, toggle, box }: Part) {
  const view = await mount({ panel, width: 1440, left: 256 });
  if (toggle) await view.screen.getByRole("button", { name: toggle }).click();
  await settled(await view.canvas());
  const part = await vi.waitFor(() => {
    const found = document.querySelector<HTMLElement>(box);
    if (!found?.checkVisibility()) throw new Error("Waiting for " + box);
    return found;
  }, slow);
  if (name === "browser panel") {
    // With a page in it, which would take the pointer from a drag that runs over it.
    window.vaBrowser!.open(location.origin + "/favicon.ico");
    await vi.waitFor(() => expect(part.querySelector("iframe")?.checkVisibility()).toBe(true));
  }
  const grip = part.querySelector<HTMLElement>("[role=separator]")!;
  return {
    grip,
    rect: () => part.getBoundingClientRect(),
    width: () => Math.round(part.getBoundingClientRect().width),
    [Symbol.asyncDispose]: () => view[Symbol.asyncDispose](),
  };
}

/** A real mouse: the browser itself decides what is under the pointer. */
function mouse(
  type: "mousePressed" | "mouseMoved" | "mouseReleased",
  x: number,
  y: number,
  clickCount = 1,
) {
  const frame = window.frameElement!.getBoundingClientRect();
  const scale = frame.width / window.innerWidth;
  return cdp().send("Input.dispatchMouseEvent", {
    type,
    x: frame.left + x * scale,
    y: frame.top + y * scale,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount,
  });
}

it.each(parts)("the edge of the $name stays under the pointer in a slow drag", async (part) => {
  start(part, null);
  await using shown = await open(part);
  const { grip, rect, width } = shown;
  const at = grip.getBoundingClientRect();
  let x = at.left + at.width / 2;
  const y = at.top + at.height / 2;
  const held = x - rect()[part.edge];
  await mouse("mousePressed", x, y);
  // Many small steps, there and back: a grip that measures from something it moves runs away.
  for (const step of [...Array(9).fill(-5), ...Array(18).fill(5), ...Array(9).fill(-5)]) {
    x += step;
    await mouse("mouseMoved", x, y);
    await vi.waitFor(() =>
      expect(Math.abs(x - held - rect()[part.edge]), `pointer at ${x}`).toBeLessThanOrEqual(2),
    );
  }
  const before = width();
  // Past its limit it stops, and it comes back only when the pointer does.
  const [min, max] = part.limits;
  const outward = part.edge === "left" ? -1 : 1;
  for (const [way, limit] of [
    [outward, max],
    [-outward, min],
  ] as const) {
    const far = x + way * (Math.abs(limit - before) + 60);
    await mouse("mouseMoved", far, y);
    await vi.waitFor(() => expect(width()).toBe(limit));
    await mouse("mouseMoved", far - way * 30, y);
    await mouse("mouseMoved", far - way * 80, y);
    await vi.waitFor(() => expect(Math.abs(Math.abs(width() - limit) - 20)).toBeLessThanOrEqual(2));
  }
  await mouse("mouseMoved", x, y);
  await vi.waitFor(() => expect(Math.abs(width() - before)).toBeLessThanOrEqual(1));
  await mouse("mouseReleased", x, y);
  await vi.waitFor(() => expect(localStorage.getItem(part.key)).toBe(String(width())));
  // The drag is over: the pointer moves on alone.
  await mouse("mouseMoved", x + 50, y);
  expect(localStorage.getItem(part.key)).toBe(String(width()));
});

it.each(parts)("the $name takes its width from the keyboard, from what is shown", async (part) => {
  const [min] = part.limits;
  // This window shows less than was chosen in a wider one, and the first key counts from what it shows.
  start(part, 1300);
  await using shown = await open(part);
  const { grip, width } = shown;
  const wide = width();
  expect(wide).toBe(part.limits[1]);
  const said = () => ({
    now: grip.getAttribute("aria-valuenow"),
    text: grip.getAttribute("aria-valuetext"),
    saved: localStorage.getItem(part.key),
  });
  const [less, more] =
    part.edge === "left" ? ["{ArrowRight}", "{ArrowLeft}"] : ["{ArrowLeft}", "{ArrowRight}"];
  grip.focus();
  expect(grip).toHaveFocus();
  for (const [keys, expected] of [
    [less, wide - 16],
    [`{Shift>}${less}{/Shift}`, wide - 96],
    [more, wide - 80],
    ["{Home}", min],
    [less, min],
    ["{End}", wide],
    [more, wide],
  ] as const) {
    await userEvent.keyboard(keys);
    await vi.waitFor(() => expect(width(), keys).toBe(expected));
    expect(said(), keys).toEqual({
      now: String(expected),
      text: `${expected} pixels wide`,
      saved: String(expected),
    });
  }
  expect(grip).toHaveFocus();
});

it.each(parts)("no page takes the pointer while the $name is dragged", async (part) => {
  start(part, null);
  await using shown = await open(part);
  // Another process draws the desktop app's page: it can keep a pointer that something else captured.
  const pages = ["iframe", "webview"].map((tag) => document.createElement(tag));
  shown.grip.parentElement!.append(...pages);
  const takes = () => pages.map((node) => getComputedStyle(node).pointerEvents);
  expect(takes()).toEqual(["auto", "auto"]);
  const at = shown.grip.getBoundingClientRect();
  const [x, y] = [at.left + at.width / 2, at.top + at.height / 2];
  await mouse("mousePressed", x, y);
  await mouse("mouseMoved", x + 5, y);
  await vi.waitFor(() => expect(takes()).toEqual(["none", "none"]));
  await mouse("mouseReleased", x + 5, y);
  await vi.waitFor(() => expect(takes()).toEqual(["auto", "auto"]));
  for (const node of pages) node.remove();
});

it("a double-click on the grip of the browser panel gives it its first width, as in Agentville", async () => {
  const part = parts[2];
  start(part, 340);
  await using shown = await open(part);
  expect(shown.width()).toBe(340);
  const at = shown.grip.getBoundingClientRect();
  const [x, y] = [at.left + at.width / 2, at.top + at.height / 2];
  for (const count of [1, 2]) {
    await mouse("mousePressed", x, y, count);
    await mouse("mouseReleased", x, y, count);
  }
  await vi.waitFor(() => expect(shown.width()).toBe(520));
  expect(localStorage.getItem(part.key)).toBe("520");
});

it.each(parts)(
  "a click on the grip of the $name keeps the width of a wider window",
  async (part) => {
    start(part, 1300);
    await using shown = await open(part);
    const at = shown.grip.getBoundingClientRect();
    const [x, y] = [at.left + at.width / 2, at.top + at.height / 2];
    await mouse("mousePressed", x, y);
    await mouse("mouseReleased", x, y);
    await vi.waitFor(() => expect(shown.width()).toBe(part.limits[1]));
    expect(localStorage.getItem(part.key)).toBe("1300");
  },
);
