import { expect, it } from "vite-plus/test";
import { importPlan } from "./plan";

it("[parity:C2] adopts a versioned town before first draw and retains later local growth", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, raw: string) => data.set(key, raw),
  };
  const key = "va.engine2.world";
  const layout = {
    seed: 33,
    blocks: { Workshop: { x: 20, y: 30, w: 40, h: 40 } },
    lots: { Workshop: {} },
  };
  const entry = { rev: 2, value: layout };
  const keys = {
    [key]: entry,
    "va.engine2.seed": { rev: 1, value: 33 },
    "va.engine2.world.demo": entry,
    "va.cam.e2": entry,
    "va.engine2.world.bad": { rev: 2, value: {} },
  };
  importPlan({ v: 2, keys }, storage);
  expect(data.size).toBe(0);
  importPlan({ v: 1, keys }, storage);
  expect(data.get(key)).toBe(JSON.stringify(layout));
  expect(data.get("va.engine2.seed")).toBe("33");
  expect(data.has("va.cam.e2")).toBe(false);
  expect(data.has("va.engine2.world.demo")).toBe(false);
  expect(data.has("va.engine2.world.bad")).toBe(false);
  data.set(key, "local growth");
  importPlan({ v: 1, keys }, storage);
  expect(data.get(key)).toBe("local growth");
  entry.rev = 1;
  importPlan({ v: 1, keys }, storage);
  expect(data.get(key)).toBe("local growth");
  entry.rev = 3;
  importPlan({ v: 1, keys }, storage);
  expect(data.get(key)).toBe(JSON.stringify(layout));
});
