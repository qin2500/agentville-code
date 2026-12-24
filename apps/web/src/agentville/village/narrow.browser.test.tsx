import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { usePanelStore } from "../panel/panelStore";
import { mount, settled, setup, shot, slow } from "./testing/mountVillage";

/** The windows to check, with what the app's own sidebar takes from each. */
const windows = [
  { width: 800, left: 208 },
  { width: 900, left: 256 },
  { width: 901, left: 256 },
  { width: 1024, left: 256 },
  { width: 1440, left: 256 },
];

it.each(windows)(
  "[parity:C16] finding V127: the peek at $width px is a sheet up to 900 px, and never lies over the app's sidebar",
  async ({ width, left }) => {
    setup();
    await using view = await mount({ panel: "full", width, left });
    await view.screen.getByRole("button", { name: "Peek at the village" }).click();
    await settled(await view.canvas());
    const peek = document.querySelector<HTMLElement>("[data-village-peek]")!;
    await vi.waitFor(() => expect(peek.getBoundingClientRect().right).toBe(width), slow);
    await shot("peek-sheet-" + width);
    const box = peek.getBoundingClientRect();
    const splitter = peek.querySelector("[role=separator]");
    if (width <= 900) {
      expect(box.left).toBe(left);
      expect(splitter?.checkVisibility() ?? false).toBe(false);
    } else {
      expect(box.left).toBeGreaterThanOrEqual(left + 380);
      expect(splitter?.checkVisibility()).toBe(true);
    }
  },
);

const box = (selector: string) => {
  const node = document.querySelector<HTMLElement>(selector);
  return node?.checkVisibility() ? node.getBoundingClientRect() : null;
};
const list = () => box("#panel")!;
const browser = () => box("aside[aria-label=Browser]");
const town = () => box("canvas")!;

/** List, village and browser panel stand side by side, from the app's sidebar to the window's edge. */
function sideBySide(left: number, width: number) {
  expect(list().left).toBe(left);
  expect(town().left).toBeGreaterThanOrEqual(list().right - 1);
  expect(town().width).toBeGreaterThanOrEqual(250);
  expect(browser()?.width ?? 300).toBeGreaterThanOrEqual(300);
  expect(town().right).toBeLessThanOrEqual(browser()?.left ?? width);
}

it.each(windows)(
  "[parity:E6] [parity:D10] finding V124: the browser panel covers nothing at $width px, and the list comes back",
  async ({ width, left }) => {
    setup();
    await using view = await mount({ panel: "docked", width, left });
    await settled(await view.canvas());
    await vi.waitFor(() => sideBySide(left, width), slow);
    const alone = list().width;
    expect(alone).toBeGreaterThanOrEqual(320);

    const toggle = view.screen.getByRole("button", { name: /^Browser/ });
    await toggle.click();
    await vi.waitFor(() => {
      expect(browser()).toBeTruthy();
      sideBySide(left, width);
    }, slow);
    await shot("browser-" + width);
    if (width === 1440) {
      // Dragged as wide as it goes, it stops where the list and the village need their room.
      await view.screen.getByRole("slider", { name: "Resize browser" }).fill("1400");
      await vi.waitFor(() => {
        expect(browser()!.width).toBeGreaterThan(520);
        sideBySide(left, width);
      }, slow);
      expect(list().width).toBeGreaterThanOrEqual(320);
      return;
    }
    // Only the rail is left of the list. Asking for the list puts the browser panel away, tabs kept.
    expect(list().width).toBeLessThan(60);
    await view.screen.getByRole("button", { name: /^Open panel/ }).click();
    await vi.waitFor(() => {
      expect(browser()).toBeNull();
      expect(list().width).toBe(alone);
      sideBySide(left, width);
    }, slow);
    await expect.element(toggle).toHaveTextContent("Browser (1)");
    // Closing the browser panel or a wider window brings the list back too, and nothing was saved.
    await toggle.click();
    await vi.waitFor(() => expect(list().width).toBeLessThan(60), slow);
    expect(usePanelStore.getState().panelMode).toBe("docked");
    await page.viewport(1440, 900);
    await vi.waitFor(() => expect(list().width).toBeGreaterThanOrEqual(320), slow);
    sideBySide(left, 1440);
    await toggle.click();
    await vi.waitFor(() => expect(browser()).toBeNull());
  },
);

it("[parity:E6] finding V124: the rail opens the list even when it was put away before the browser came", async () => {
  setup();
  await using view = await mount({ panel: "collapsed", width: 1024, left: 256 });
  await settled(await view.canvas());
  await view.screen.getByRole("button", { name: /^Browser/ }).click();
  await vi.waitFor(() => sideBySide(256, 1024), slow);
  await view.screen.getByRole("button", { name: /^Open panel/ }).click();
  await vi.waitFor(() => {
    expect(browser()).toBeNull();
    expect(list().width).toBeGreaterThanOrEqual(320);
  }, slow);
  // The key for the search box opens the list the same way, with the keyboard in the box.
  await view.screen.getByRole("button", { name: /^Browser/ }).click();
  await vi.waitFor(() => expect(list().width).toBeLessThan(60), slow);
  await userEvent.keyboard("/");
  await vi.waitFor(() => expect(browser()).toBeNull(), slow);
  expect(document.activeElement?.closest("#panel")).toBeTruthy();
  expect(document.activeElement?.tagName).toBe("INPUT");
});

it.each(windows)(
  "[parity:C16] finding V124: the peek beside the browser panel at $width px leaves the list its width",
  async ({ width, left }) => {
    setup();
    await using view = await mount({ panel: "full", width, left });
    await view.screen.getByRole("button", { name: "Peek at the village" }).click();
    await settled(await view.canvas());
    await view.screen.getByRole("button", { name: /^Browser/ }).click();
    const peek = () => box("[data-village-peek]")!;
    await vi.waitFor(() => {
      expect(peek().right).toBeLessThanOrEqual(browser()!.left);
      expect(peek().left).toBeGreaterThanOrEqual(left);
      expect(list().right).toBeLessThanOrEqual(browser()!.left);
      // A sheet lies along the bottom; a column stands beside the list.
      expect(list().width).toBeGreaterThanOrEqual(width < 1440 ? width - left - 400 : 320);
      if (width === 1440) expect(peek().left).toBeGreaterThanOrEqual(list().right - 1);
      else expect(peek().width).toBe(list().width);
    }, slow);
    await shot("peek-browser-" + width);
  },
);

it.each(windows)(
  "[parity:D10] finding V40: a list as wide as it goes leaves the village its room at $width px",
  async ({ width, left }) => {
    setup();
    usePanelStore.getState().setPanelWidth(1400, false);
    await using view = await mount({ panel: "docked", width, left });
    await settled(await view.canvas());
    await vi.waitFor(() => {
      expect(town().right).toBe(width);
      expect(town().width).toBeGreaterThanOrEqual(260);
      expect(list().width).toBeGreaterThanOrEqual(320);
    }, slow);
    // The village's own buttons fit in it.
    const buttons = [...document.querySelectorAll("canvas ~ * button")]
      .filter((node) => node.checkVisibility())
      .map((node) => node.getBoundingClientRect());
    expect(buttons.length).toBeGreaterThan(0);
    for (const at of buttons) expect(at.left).toBeGreaterThanOrEqual(town().left);
    usePanelStore.getState().setPanelWidth(null);
  },
);
