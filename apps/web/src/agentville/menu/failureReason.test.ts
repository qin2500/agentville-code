import { createEngineClient, EngineRequestError } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { mSource } from "gt-react";
import { expect, it, vi } from "vite-plus/test";

import { engine, whyUnread } from "../usage/engine";
import { failureReason } from "./events";

it("says why a request failed without the request itself", async () => {
  const answer = (response: Response) =>
    createEngineClient({ baseUrl: "http://engine", fetch: async () => response })
      .get("helper", S.Struct({ enabled: S.Boolean }))
      .then(
        () => "",
        (error) => failureReason(error, mSource),
      );
  expect(await answer(Response.json({ error: "disk is full" }, { status: 500 }))).toBe(
    "disk is full",
  );
  expect(await answer(new Response("<html>", { status: 502 }))).toBe(
    "The engine refused with status 502.",
  );
  for (const unreadable of [Response.json({ enabled: "yes" }), new Response("<html>")])
    expect(await answer(unreadable)).toBe("The engine's answer couldn't be read.");
  expect(failureReason(new Error("Write a prompt for the new agent."), mSource)).toBe(
    "Write a prompt for the new agent.",
  );
  expect(
    failureReason(new EngineRequestError("act/run", 400, { error: "Too late" }), mSource),
  ).toBe("Too late");
});

it("calls the server unreachable only when the request got no answer", async () => {
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const failing = async (request: typeof fetch) => {
    vi.stubGlobal("fetch", request);
    const error: unknown = await engine.get("helper", S.Unknown).catch((e: unknown) => e);
    return { error, says: [failureReason(error, mSource), whyUnread(error, mSource)] };
  };
  const refused = await failing(() => Promise.reject(new TypeError("Failed to fetch")));
  expect(refused.says).toEqual([
    "The Agentville server isn't reachable.",
    "Couldn't reach the Agentville engine.",
  ]);

  // A fault in our own code while the answer is read must not send anybody to the engine.
  const fault = new TypeError("undefined is not a function");
  const broken = await failing(async () =>
    Object.assign(new Response("{}"), { json: () => Promise.reject(fault) }),
  );
  expect(broken.says).toEqual([
    "undefined is not a function",
    "Couldn't load this: undefined is not a function",
  ]);

  const aborted = new DOMException("Stopped", "AbortError");
  expect((await failing(() => Promise.reject(aborted))).error).toBe(aborted);
});
