import { expect, it, vi } from "vite-plus/test";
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
