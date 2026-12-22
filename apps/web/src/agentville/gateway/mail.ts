import * as S from "effect/Schema";

const text = S.optionalKey(S.NullOr(S.String));
const time = S.optionalKey(S.NullOr(S.Number));
const message = { subject: text, body: S.String, agentName: text };
export const Mail = S.Struct({
  name: S.String,
  agents: S.Array(
    S.Struct({
      id: S.String,
      name: S.String,
      project: text,
      live: S.Boolean,
      important: S.Boolean,
      talk: S.Number,
    }),
  ),
  awaiting: S.Array(
    S.Struct({
      ...message,
      key: S.String,
      from: S.String,
      agentId: text,
      decision: S.Literals(["send", "keep", "reject"]),
      reason: text,
      deadline: time,
    }),
  ),
  outbox: S.Array(
    S.Struct({
      ...message,
      id: S.String,
      kind: S.Literals(["ask", "reply"]),
      to: text,
      key: text,
      held: S.Boolean,
      heldWhy: text,
      autoAt: time,
    }),
  ),
});
export type Agent = (typeof Mail.Type.agents)[number];
export type Incoming = (typeof Mail.Type.awaiting)[number];
export type Outgoing = (typeof Mail.Type.outbox)[number];
export type Item = Incoming | Outgoing;
export function clock(item: Item, now: number) {
  if ("id" in item && item.held)
    return item.heldWhy ? `Waiting for you: ${item.heldWhy}` : "Held: waits for you";
  const at = "id" in item ? item.autoAt : item.deadline;
  if (!at) return "Waiting for you";
  const seconds = Math.ceil((at - now) / 1000);
  if ("id" in item)
    return seconds > 0 ? `Sends by itself in ${seconds} s unless you choose` : "Sending…";
  const action =
    item.decision === "reject" ? "Rejected" : item.decision === "send" ? "Sent" : "Kept";
  return seconds > 0
    ? `${action} in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} unless you choose`
    : "Carrying out the judge's call…";
}
export function verdict(item: Incoming) {
  if (item.decision === "reject")
    return "Judge: looks like a troll or scam, so it will be rejected";
  if (item.decision === "send" && item.agentName) return `Judge: send to ${item.agentName}`;
  return "Judge: no agent fits, so it will stay in the mailbox";
}
export function destination(item: Outgoing) {
  return item.kind === "reply" ? `reply to ${item.key}` : `to ${item.to}`;
}
export function groups(agents: readonly Agent[], chosen: string, suggested?: string | null) {
  const short = agents
    .filter((a) => a.important || a.talk >= 2 || a.id === chosen || a.id === suggested)
    .sort(
      (a, b) =>
        b.talk - a.talk ||
        Number(b.important) - Number(a.important) ||
        a.name.localeCompare(b.name),
    );
  const rest = agents
    .filter((a) => !short.includes(a))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [short, rest.filter((a) => a.live), rest.filter((a) => !a.live)] as const;
}
