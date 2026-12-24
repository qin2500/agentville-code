import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";
import { banner, estimate, tokens } from "./display";

it("[parity:F19] keeps the resuming notice even after pause is disabled", () => {
  const state = { enabled: false, state: "paused", agents: [], until: null };
  expect(banner(state, mSource)).toBe("");
  expect(banner({ ...state, state: "resuming" }, mSource)).toContain("resuming agents");
  expect(banner({ ...state, enabled: true, agents: [{}, {}] }, mSource)).toContain(
    "2 agents paused",
  );
});
it("[parity:F22] [parity:F23] distinguishes capped weekly forecasts and missing limits", () => {
  expect([6200, 14600, 3400000].map(tokens)).toEqual(["6.2k", "15k", "3.4M"]);
  expect(estimate({ used: 0, state: "none" }, mSource)).toBe("No 5-hour limit");
  expect(estimate({ used: 17, state: "runsOut", basis: "flatOut", at: 123456 }, mSource)).toContain(
    "Earliest",
  );
  expect(estimate({ used: 100, state: "out" }, mSource)).toContain("Out of usage");
});
