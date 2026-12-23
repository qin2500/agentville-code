import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { TermClientFrame, TermEnded, TermOpenResult, TermServerFrame } from "./terminals.ts";

const decodeFrame = Schema.decodeUnknownSync(TermServerFrame);
const decodeOpenResult = Schema.decodeSync(TermOpenResult);
const decodeEnded = Schema.decodeUnknownSync(TermEnded);
const encodeClientFrame = Schema.encodeSync(TermClientFrame);

describe("terminal frames", () => {
  it("decodes the engine's control frames", () => {
    expect(
      decodeFrame({
        type: "attached",
        name: "DB Lead",
        kind: "attach",
        replay: 12,
        cols: 100,
        rows: 30,
      }),
    ).toMatchObject({ type: "attached", cols: 100 });
    expect(decodeFrame({ type: "pong" })).toEqual({ type: "pong" });
    expect(decodeFrame({ type: "ending", why: "server-restart" })).toEqual({
      type: "ending",
      why: "server-restart",
    });
    expect(decodeFrame({ type: "exit", code: 7, signal: null, why: null })).toMatchObject({
      type: "exit",
      code: 7,
    });
  });

  it("rejects an unknown frame", () => {
    expect(() => decodeFrame({ type: "output", data: "secret" })).toThrow();
  });

  it("decodes open results and the ended refusal", () => {
    expect(
      decodeOpenResult({
        ticket: "t",
        existing: false,
        kind: "attach",
        name: "DB Lead",
        boot: "b",
      }).boot,
    ).toBe("b");
    expect(
      decodeEnded({
        error: "The terminal session has ended",
        ended: true,
        why: "idle",
      }),
    ).toEqual({ ended: true, why: "idle" });
  });

  it("encodes what the page sends", () => {
    expect(encodeClientFrame({ type: "resize", cols: 120, rows: 40, repaint: true })).toEqual({
      type: "resize",
      cols: 120,
      rows: 40,
      repaint: true,
    });
    expect(encodeClientFrame({ type: "input", data: "\x1b\r" })).toEqual({
      type: "input",
      data: "\x1b\r",
    });
  });
});
