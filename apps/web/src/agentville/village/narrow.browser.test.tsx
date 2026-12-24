import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { usePanelStore } from "../panel/panelStore";
import { paritySnapshot } from "./parity.fixture";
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
      view.screen.getByRole("separator", { name: "Resize browser" }).element().focus();
      await userEvent.keyboard("{End}");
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
    // The canvas takes its new size after the list has its own.
    await vi.waitFor(() => {
      expect(list().width).toBeGreaterThanOrEqual(320);
      sideBySide(left, 1440);
    }, slow);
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

const input = (selector: string) => document.querySelector<HTMLInputElement>(selector);
/** The village at 900 or 1024 px, its list in use, and a page that an agent opens meanwhile. */
async function listInUse(width: number) {
  setup();
  localStorage.removeItem("agentville.browser.expanded");
  usePanelStore.getState().setQuery("");
  let now: object = paritySnapshot();
  const view = await mount({ panel: "docked", width, left: 256, snapshot: () => now });
  await settled(await view.canvas());
  await vi.waitFor(() => expect(list().width).toBeGreaterThanOrEqual(320), slow);
  const toggle = view.screen.getByRole("button", { name: /^Browser/ });
  return {
    view,
    toggle,
    async agentOpens(id: string) {
      const url = location.origin + "/favicon.ico?" + id;
      now = { ...paritySnapshot(), browserOpen: [{ id, url, agentName: "lead", at: 1 }] };
      await vi.waitFor(() => expect(toggle.element().textContent).toContain("(1)"), slow);
    },
    [Symbol.asyncDispose]: () => view[Symbol.asyncDispose](),
  };
}
const listStays = () => {
  expect(browser()).toBeNull();
  expect(list().width).toBeGreaterThanOrEqual(320);
};

it.each([900, 1024])(
  "[parity:E6] a page an agent opens waits while someone types in the search box at %i px",
  async (width) => {
    await using app = await listInUse(width);
    const search = input("#q")!;
    search.focus();
    await userEvent.keyboard("lea");
    await app.agentOpens("typing-" + width);
    listStays();
    expect(document.activeElement).toBe(search);
    await userEvent.keyboard("d");
    expect(search.value).toBe("lead");
    await shot("typing-" + width);
    // Elsewhere in the list is still the list.
    await userEvent.tab();
    expect(document.activeElement?.closest("#panel")).toBeTruthy();
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(search);
    listStays();

    // The keyboard leaves the list: the page opens, beside the list's rail.
    (await app.view.canvas()).focus();
    await vi.waitFor(() => {
      expect(browser()).toBeTruthy();
      sideBySide(256, width);
    }, slow);
    expect(list().width).toBeLessThan(60);
    // The search is still there when the list comes back.
    await app.view.screen.getByRole("button", { name: /^Open panel/ }).click();
    await vi.waitFor(() => expect(input("#q")?.value).toBe("lead"), slow);
    usePanelStore.getState().setQuery("");
  },
);

it("[parity:E6] a page an agent opens waits while a row's menu or its edit form is in use", async () => {
  await using app = await listInUse(1024);
  const row = document.querySelector<HTMLElement>('#panel [data-av-row][data-id="errored"]')!;
  row.focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  const menu = () => document.querySelector("dialog[data-av-menu]");
  await vi.waitFor(() => expect(menu()?.contains(document.activeElement)).toBe(true), slow);
  await vi.waitFor(() => expect(menu()!.querySelector("[role=menuitem]")).toBeTruthy(), slow);
  await app.agentOpens("menu");
  listStays();
  const edit = [...menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) =>
    item.textContent?.startsWith("Edit"),
  )!;
  edit.click();
  const name = await vi.waitFor(() => {
    const field = input("dialog[data-av-menu] input[name=name]");
    if (document.activeElement !== field || !field) throw new Error("Waiting for the edit form");
    return field;
  }, slow);
  await userEvent.keyboard("x");
  const typed = name.value;
  listStays();
  await userEvent.keyboard("y");
  expect(name.value).toBe(typed + "y");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(menu()).toBeNull(), slow);

  // Pressing its button opens the waiting page, once.
  input("#q")!.focus();
  await app.toggle.click();
  await vi.waitFor(() => expect(browser()).toBeTruthy(), slow);
  await userEvent.tab();
  expect(browser()).toBeTruthy();
  expect(list().width).toBeLessThan(60);
});

it("[parity:E6] a page an agent opens shows at once when nobody uses the list", async () => {
  await using app = await listInUse(1024);
  (await app.view.canvas()).focus();
  await app.agentOpens("at-once");
  await vi.waitFor(() => {
    expect(browser()).toBeTruthy();
    sideBySide(256, 1024);
  }, slow);
});
