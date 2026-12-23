import { expect, it } from "vite-plus/test";
import { clock, groups, verdict, type Outgoing } from "./mail";

const outgoing: Outgoing = {
  id: "out",
  kind: "ask",
  to: "Example",
  body: "Hello",
  held: false,
  autoAt: 15000,
};
it("[parity:H4] counts down to the server deadline and gives holds priority", () => {
  expect(clock(outgoing, 0)).toBe("Sends by itself in 15 s unless you choose");
  expect(clock(outgoing, 14999)).toBe("Sends by itself in 1 s unless you choose");
  expect(clock(outgoing, 15000)).toBe("Sending…");
  expect(clock({ ...outgoing, held: true }, 16000)).toBe("Held: waits for you");
  expect(clock({ ...outgoing, held: true, heldWhy: "sensitive content" }, 16000)).toBe(
    "Waiting for you: sensitive content",
  );
  expect(clock({ ...outgoing, autoAt: null }, 0)).toBe("Waiting for you");
  expect(clock(outgoing, 90000, undefined, 11500)).toBe("Paused while you're here: 12 s left");
  expect(clock({ ...outgoing, paused: true }, 3000)).toBe("Paused while you're here: 12 s left");
  expect(clock({ ...outgoing, paused: true }, 90000)).toBe("Paused while you're here: 0 s left");
  expect(clock({ ...outgoing, held: true }, 0, undefined, 11500)).toBe("Held: waits for you");
});
it("[parity:H6] describes each judge decision and never invents a deadline", () => {
  const item = {
    key: "message",
    from: "Example",
    body: "Hello",
    agentName: "Agent",
    decision: "send" as const,
    deadline: 61000,
  };
  expect(verdict(item)).toBe("Judge: send to Agent");
  expect(clock(item, 0)).toBe("Sent in 1:01 unless you choose");
  expect(clock({ ...item, decision: "keep" }, 60000)).toBe("Kept in 0:01 unless you choose");
  expect(clock({ ...item, decision: "reject" }, 60000)).toBe("Rejected in 0:01 unless you choose");
  expect(clock({ ...item, deadline: null }, 100000)).toBe("Waiting for you");
});
it("[parity:H7] ranks frequent agents and keeps selected and suggested agents when collapsed", () => {
  const agents = ["Z", "B", "C", "D", "E", "F"].map((name, i) => ({
    name,
    id: name,
    talk: i === 0 ? 5 : 0,
    important: i === 1,
    live: i !== 5,
  }));
  expect(groups(agents, "C", "D").map((list) => list.map((a) => a.id))).toEqual([
    ["Z", "B", "C", "D"],
    ["E"],
    ["F"],
  ]);
});
