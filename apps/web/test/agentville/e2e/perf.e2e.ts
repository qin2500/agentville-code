/**
 * Village frame times on a town of 400 agents. Headless Chromium draws on the CPU, so the budget is
 * looser than the 4 ms a GPU gets (upstream tools/perf). `AVC_FRAME_BUDGET_MS` sets it.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";

import { expect, test, upstreamModule } from "./fixtures.ts";
import { openTown, scene, settled } from "./villagePage.ts";

const BUDGET_MS = Number(process.env.AVC_FRAME_BUDGET_MS ?? 16);
/** The page draws at most this often (`villageFps`). */
const FPS = 8;
const FRAMES = 60;
/** The middle of three decides: one slow run on a shared machine is no slower village. */
const RUNS = 3;

const { prepareBigHome } = await upstreamModule<{
  readonly prepareBigHome: (dir: string, extra: number) => Record<string, string>;
}>("e2e/helpers.mjs");

test.use({ engineHome: { make: (dir: string) => prepareBigHome(dir, 387) } });

const at = (times: ReadonlyArray<number>, share: number) =>
  times.toSorted((a, b) => a - b)[Math.floor(times.length * share)]!;
const median = (times: ReadonlyArray<number>) => at(times, 0.5);

test("[parity:J6] the village draws 400 agents inside its frame budget, near and far", async ({
  page,
}, info) => {
  test.setTimeout(300_000);
  // The time of each animation-frame callback in which the village drew.
  await page.addInitScript(() => {
    type Canvas = HTMLCanvasElement & { describe?: () => { loop: { frames: number } } };
    const times: number[] = [];
    let seen = 0;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      request((time) => {
        const start = performance.now();
        callback(time);
        const spent = performance.now() - start;
        const canvas = document.querySelector<Canvas>("canvas");
        const frames = canvas?.describe?.().loop.frames ?? 0;
        if (frames > seen) times.push(spent);
        seen = frames;
      });
    Object.assign(window, { villageFrames: times });
  });
  const frames = () =>
    page.evaluate(() => (window as unknown as { villageFrames: number[] }).villageFrames);
  const clear = () =>
    page.evaluate(() => {
      (window as unknown as { villageFrames: number[] }).villageFrames.length = 0;
    });

  const report: Record<string, object> = {};
  for (const [name, z] of [
    ["near", 2],
    ["far", 0.25],
  ] as const) {
    await openTown(page, { x: 0, y: 0, z });
    const town = await scene(page);
    expect(town.agents.length).toBeGreaterThan(390);
    expect(town.camera.z).toBe(z);
    await settled(page);
    const client = await page.context().newCDPSession(page);
    await client.send("Performance.enable");
    const measure = async () => {
      const { metrics } = await client.send("Performance.getMetrics");
      const value = (key: string) => metrics.find((metric) => metric.name === key)!.value;
      return { at: value("Timestamp"), busy: value("TaskDuration") };
    };
    const runs = [];
    while (runs.length < RUNS) {
      await clear();
      const before = await measure();
      await expect
        .poll(async () => (await frames()).length, { timeout: 60_000 })
        .toBeGreaterThanOrEqual(FRAMES);
      const after = await measure();
      const times = await frames();
      const seconds = after.at - before.at;
      runs.push({
        frames: times.length,
        p95Ms: at(times, 0.95),
        medianMs: median(times),
        fps: times.length / seconds,
        mainThread: (after.busy - before.busy) / seconds,
      });
    }
    const p95Ms = median(runs.map((run) => run.p95Ms));
    report[name] = { p95Ms, agents: town.agents.length, runs };
    expect.soft(p95Ms, `${name}: 95th percentile frame`).toBeLessThan(BUDGET_MS);
    const fps = median(runs.map((run) => run.fps));
    expect.soft(fps, `${name}: frames a second`).toBeLessThanOrEqual(FPS + 1);
  }
  const file = info.outputPath("village-frames.json");
  NodeFS.writeFileSync(file, JSON.stringify(report, null, 2));
  await info.attach("village-frames.json", { path: file, contentType: "application/json" });
  console.log(`village frames ${JSON.stringify(report)}`);
});
