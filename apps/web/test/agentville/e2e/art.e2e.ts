/**
 * Captures the village for a visual check: every zoom step, day and night, and each settlement up
 * close. The PNGs go to `AGENTVILLE_SHOTS`, or beside the test's other output.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import { expect, test } from "./fixtures.ts";
import { openTown, scene, settled } from "./villagePage.ts";

const ZOOMS = [0.25, 0.5, 1, 2, 3, 4];

/**
 * Mean brightness, and detail: the share of the island's pixels unlike the one beside them. Drawn
 * tiles score about 0.4 up to 1x, flat ones below 0.1; larger zooms repeat each pixel.
 */
const look = (page: Page) =>
  page.locator("canvas").evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext("2d")!;
    context.drawImage(canvas, 0, 0);
    const { data } = context.getImageData(0, 0, copy.width, copy.height);
    const pixel = (index: number) =>
      (data[index]! << 16) | (data[index + 1]! << 8) | data[index + 2]!;
    const sea = 0x1b4a7a;
    let brightness = 0;
    let island = 0;
    let edges = 0;
    for (let index = 0; index + 4 < data.length; index += 4) {
      const here = pixel(index);
      brightness += 0.2126 * (here >> 16) + 0.7152 * ((here >> 8) & 255) + 0.0722 * (here & 255);
      if (here === sea) continue;
      island++;
      if (here !== pixel(index + 4)) edges++;
    }
    return { brightness: (brightness * 4) / data.length, detail: edges / island };
  });

test("[parity:J6] captures the village at every zoom, by day and by night", async ({
  page,
}, info) => {
  test.setTimeout(400_000);
  const out = process.env.AGENTVILLE_SHOTS ?? info.outputPath("village");
  NodeFS.mkdirSync(out, { recursive: true });
  const index: object[] = [];
  const capture = async (name: string) => {
    await settled(page);
    const file = `${name}.png`;
    await page.locator("canvas").screenshot({ path: NodePath.join(out, file) });
    const seen = await look(page);
    index.push({ file, z: (await scene(page)).camera.z, ...seen });
    return seen;
  };

  const brightness: Record<string, number> = {};
  for (const [time, hour] of [
    ["day", 12],
    ["night", 0],
  ] as const) {
    await page.clock.setFixedTime(new Date(2026, 0, 15, hour));
    for (const z of time === "day" ? ZOOMS : [1]) {
      await openTown(page, { x: 0, y: 0, z });
      expect((await scene(page)).camera.z).toBe(z);
      const seen = await capture(`${time}-z${z}`);
      // Full detail at every distance, never a simplified map.
      if (z <= 1) expect(seen.detail, `${time} at ${z}x`).toBeGreaterThan(0.3);
      if (z === 1) brightness[time] = seen.brightness;
    }
  }
  expect(brightness.night).toBeLessThan(brightness.day! * 0.9);

  await page.clock.setFixedTime(new Date(2026, 0, 15, 12));
  const { projects } = await scene(page);
  expect(projects.length).toBeGreaterThan(1);
  for (const { name, tiles } of projects) {
    await openTown(page, { x: tiles.x + tiles.w / 2, y: tiles.y + tiles.h / 2, z: 2 });
    await capture(`settlement-${name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`);
  }
  NodeFS.writeFileSync(NodePath.join(out, "index.json"), JSON.stringify(index, null, 2));
});
