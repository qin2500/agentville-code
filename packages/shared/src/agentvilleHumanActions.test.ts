import { describe, expect, it } from "vite-plus/test";

import { isAgentvilleHumanAction } from "./agentvilleHumanActions.ts";

describe("isAgentvilleHumanAction", () => {
  it.each([
    ["POST", "/gateway/outbox/decide"],
    ["PATCH", "/accounts/work%40example.com"],
    ["DELETE", "/accounts/acct-1"],
  ])("allows %s %s", (method, path) => {
    expect(isAgentvilleHumanAction(method, path)).toBe(true);
  });

  it.each([
    ["GET", "/accounts/acct-1"],
    ["post", "/gateway/outbox/decide"],
    ["POST", "/gateway/outbox/hold"],
    ["POST", "/gateway/outbox/decide/"],
    ["POST", "/gateway/outbox/decide?x=1"],
    ["POST", "/gateway/outbox/decide#x"],
    ["POST", "/gateway/outbox/decide\n"],
    ["POST", "gateway/outbox/decide"],
    ["POST", "//evil.example/pick-folder"],
    ["DELETE", "/accounts/.."],
    ["DELETE", "/accounts/%2e%2e"],
    ["DELETE", "/accounts/a?b"],
    ["DELETE", "/accounts/a#b"],
    ["DELETE", "/accounts/..\\term\\a1"],
    ["DELETE", "/accounts/a/b"],
    ["DELETE", "/accounts/"],
  ])("refuses %s %j", (method, path) => {
    expect(isAgentvilleHumanAction(method, path)).toBe(false);
  });
});
