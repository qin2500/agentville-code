import { createEngineClient, EngineRequestError } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { failureReason } from "./events";

it("says why a request failed without the request itself", async () => {
  const answer = (response: Response) =>
    createEngineClient({ baseUrl: "http://engine", fetch: async () => response })
      .get("helper", S.Struct({ enabled: S.Boolean }))
      .then(() => "", failureReason);
  expect(await answer(Response.json({ error: "disk is full" }, { status: 500 }))).toBe(
    "disk is full",
  );
  expect(await answer(new Response("<html>", { status: 502 }))).toBe(
    "The engine refused with status 502.",
  );
  expect(await answer(Response.json({ enabled: "yes" }))).toBe(
    "The engine's answer couldn't be read.",
  );
  expect(failureReason(new TypeError("Failed to fetch"))).toBe(
    "The Agentville server isn't reachable.",
  );
  expect(failureReason(new Error("Write a prompt for the new agent."))).toBe(
    "Write a prompt for the new agent.",
  );
  expect(failureReason(new EngineRequestError("act/run", 400, { error: "Too late" }))).toBe(
    "Too late",
  );
});
