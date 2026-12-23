import { expect, it } from "vite-plus/test";
import { actions } from "../handoffs/model";
import { pinDefault } from "./model";

it("[parity:G6] pins the default without changing the source order", () => {
  const order = ["claude", "gemini"];
  expect(pinDefault(order, "gemini")).toEqual({
    defaultProvider: "gemini",
    providerOrder: ["gemini", "claude"],
  });
  expect(order[0]).toBe("claude");
});
it("[parity:G9] offers only actions the engine accepts", () => {
  expect(actions("planned")).toEqual(["approve", "dismiss"]);
  expect(actions("failed")).toEqual(["retry", "dismiss"]);
  for (const state of ["started", "done"]) expect(actions(state)).toEqual(["undo"]);
  for (const state of ["cancelled", "undone", "starting", "unknown"])
    expect(actions(state)).toEqual([]);
});
