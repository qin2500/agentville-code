import { expect, type Page } from "playwright/test";

/** What `canvas.describe()` answers in a development build (`VillageCanvas.tsx`). */
export interface VillageScene {
  readonly camera: { readonly x: number; readonly y: number; readonly z: number };
  readonly viewport: { readonly w: number; readonly h: number };
  readonly projects: ReadonlyArray<{
    readonly name: string;
    readonly tiles: {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
  }>;
  readonly agents: ReadonlyArray<{ readonly id: string; readonly rect: object | null }>;
  readonly loop: {
    readonly active: boolean;
    readonly fps: number;
    readonly frames: number;
    readonly engine: string;
  };
}

export const scene = (page: Page) =>
  page
    .getByLabel("Village", { exact: false })
    .and(page.locator("canvas"))
    .evaluate((canvas) =>
      (canvas as HTMLCanvasElement & { describe: () => VillageScene }).describe(),
    );

/** Opens the village beside a docked panel, at `camera` when one is given, and waits until it draws. */
export async function openTown(
  page: Page,
  camera?: { readonly x: number; readonly y: number; readonly z: number },
) {
  await page.addInitScript((saved) => {
    localStorage.setItem("va.panel", '"docked"');
    localStorage.setItem("va.hideQuiet", "false");
    if (saved) localStorage.setItem("va.cam.e2", JSON.stringify({ v: 2, ...saved }));
  }, camera ?? null);
  await page.goto("/village");
  await expect(page.locator("canvas")).toBeVisible({ timeout: 90_000 });
  await expect
    .poll(
      async () => {
        const { agents, loop } = await scene(page);
        return agents.length > 0 && loop.engine === "ready" && loop.frames > 0;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
}

/** Waits until every tile in view is drawn. While it bakes, it shows flat tiles and draws nonstop. */
export async function settled(page: Page) {
  let frames = (await scene(page)).loop.frames;
  let calm = 0;
  await expect
    .poll(
      async () => {
        const { loop } = await scene(page);
        const drawn = loop.frames - frames;
        frames = loop.frames;
        calm = drawn > 0 && drawn <= loop.fps + 2 ? calm + 1 : 0;
        return calm;
      },
      { timeout: 60_000, intervals: [1000] },
    )
    .toBeGreaterThanOrEqual(2);
}
