import { EngineRequestError } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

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
      paused: S.optionalKey(S.Boolean),
    }),
  ),
});
export type Agent = (typeof Mail.Type.agents)[number];
export type Incoming = (typeof Mail.Type.awaiting)[number];
export type Outgoing = (typeof Mail.Type.outbox)[number];
export type Item = Incoming | Outgoing;
/** `left` is a countdown this page has stopped, in milliseconds. */
export function clock(item: Item, now: number, resolve: MessageResolver = mSource, left?: number) {
  if ("id" in item && item.held)
    return item.heldWhy
      ? resolve(msg`Waiting for you: ${{ reason: item.heldWhy }}`)
      : resolve(msg("Held: waits for you"));
  const at = "id" in item ? item.autoAt : item.deadline;
  if (!at) return resolve(msg("Waiting for you"));
  const seconds = Math.ceil((left ?? at - now) / 1000);
  if ("id" in item && (item.paused || left !== undefined))
    return resolve(msg`Paused while you're here: ${{ seconds: Math.max(0, seconds) }} s left`);
  if ("id" in item)
    return seconds > 0
      ? resolve(msg`Sends by itself in ${{ seconds }} s unless you choose`)
      : resolve(msg("Sending…"));
  if (seconds <= 0) return resolve(msg("Carrying out the judge's call…"));
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  if (item.decision === "reject") return resolve(msg`Rejected in ${{ time }} unless you choose`);
  if (item.decision === "send") return resolve(msg`Sent in ${{ time }} unless you choose`);
  return resolve(msg`Kept in ${{ time }} unless you choose`);
}
export function verdict(item: Incoming, resolve: MessageResolver = mSource) {
  if (item.decision === "reject")
    return resolve(msg("Judge: looks like a troll or scam, so it will be rejected"));
  if (item.decision === "send" && item.agentName)
    return resolve(msg`Judge: send to ${{ agent: item.agentName }}`);
  return resolve(msg("Judge: no agent fits, so it will stay in the mailbox"));
}
export function destination(item: Outgoing, resolve: MessageResolver = mSource) {
  return item.kind === "reply"
    ? resolve(msg`reply to ${{ message: String(item.key) }}`)
    : resolve(msg`to ${{ recipient: String(item.to) }}`);
}
export function title(item: Item, resolve: MessageResolver = mSource) {
  return "id" in item
    ? resolve(
        msg`${{ agent: String(item.agentName) }} wants to send ${{ destination: destination(item, resolve) }}`,
      )
    : resolve(msg`Message from ${{ sender: item.from }}`);
}
/** The engine's own words when it refused, otherwise the error's. */
export function errorText(error: unknown, fallback: string, resolve: MessageResolver) {
  if (error instanceof TypeError) return resolve(msg("The Agentville server isn't reachable."));
  if (error instanceof EngineRequestError) {
    const body = error.body as { readonly error?: unknown } | undefined;
    if (typeof body?.error === "string") return body.error;
  }
  return error instanceof Error ? error.message : fallback;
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
