import { expect, it } from "@effect/vitest";

import { lsofPortHolderCommand, parseLsofPortHolder } from "./portHolder.ts";

it("reads the first process that lsof names, and none from an empty answer", () => {
  expect(parseLsofPortHolder("p812\ncpython3.14\nf5\np813\ncnode\nf6\n")).toEqual({
    pid: 812,
    name: "python3.14",
  });
  expect(parseLsofPortHolder("p812\ncnode-MainThread\nf5\n")).toEqual({ pid: 812, name: "node" });
  expect(parseLsofPortHolder("p812\nc\nf5\n")).toEqual({ pid: 812, name: null });
  expect(parseLsofPortHolder("")).toBeNull();
  expect(parseLsofPortHolder("sh: lsof: not found\n")).toBeNull();
});

it("asks the system's own lsof, without a shell, for listeners on that port", () => {
  expect(lsofPortHolderCommand("darwin", 5275)).toEqual({
    command: "/usr/sbin/lsof",
    args: ["-nP", "-w", "-iTCP:5275", "-sTCP:LISTEN", "-F", "pc"],
  });
  expect(lsofPortHolderCommand("linux", 5275).command).toBe("/usr/bin/lsof");
});
