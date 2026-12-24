import { expect, it } from "vite-plus/test";
import { readKept } from "./outage";

const known = { since: 1_000, failed: 4, answered: true };
const kept = JSON.stringify({ ...known, leftAt: 50_000 });

it("goes on with an outage that the page left a moment ago", () => {
  expect(readKept(kept, 51_000)).toEqual(known);
});

it("begins again after a longer break, a clock set back, or anything it didn't write", () => {
  expect(readKept(kept, 81_000)).toBeNull();
  expect(readKept(kept, 49_000)).toBeNull();
  for (const text of [null, "", "{", "null", '{"since":1}']) {
    expect(readKept(text, 51_000)).toBeNull();
  }
});
