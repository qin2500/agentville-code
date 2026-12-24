import { expect, it } from "@effect/vitest";

import { lsofPortHolderCommand, parseLsofPortHolder } from "./portHolder.ts";

it("reads the first process that lsof names, and none from an empty answer", () => {
  expect(parseLsofPortHolder("p812\ncpython3.14\nf5\np813\ncnode\nf6\n")).toEqual({
    pid: 812,
    name: "python3.14",
  });
  expect(parseLsofPortHolder("p812\nc\nf5\n")).toEqual({ pid: 812, name: null });
  expect(parseLsofPortHolder("")).toBeNull();
  expect(parseLsofPortHolder("sh: lsof: not found\n")).toBeNull();
});

it("asks only for listeners on that port", () => {
  expect(lsofPortHolderCommand(5275).args).toEqual(
    expect.arrayContaining(["-iTCP:5275", "-sTCP:LISTEN"]),
  );
});
