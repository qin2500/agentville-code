import { EngineRequestError } from "@t3tools/agentville-client";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { useEffect } from "react";
import { toastManager } from "../../components/ui/toast";
import { useStableCallback } from "../../hooks/useStableCallback";
import { villageClient, villageStore } from "../village/store";
import { destination, title, type Incoming, type Item, type Outgoing } from "./mail";
import { idOf, itemsOf, mailOf } from "./popup";

const Outbox = S.Struct({
  items: S.Array(
    S.Struct({
      id: S.String,
      status: S.String,
      /** It sent itself. */
      auto: S.optionalKey(S.Boolean),
      detail: S.optionalKey(S.NullOr(S.String)),
    }),
  ),
});
type Sent = (typeof Outbox.Type.items)[number];

const text = S.optionalKey(S.NullOr(S.String));
/** The newest incoming messages, also those that no longer wait, and what became of each. */
const Recent = S.Struct({
  recent: S.Array(S.Struct({ key: S.String, routeStatus: text, routedTo: text, reason: text })),
});
type Routed = (typeof Recent.Type.recent)[number];
const decodeRecent = S.decodeUnknownOption(Recent);

/** Still on its way: the next answer may say more. */
const UNDECIDED = ["pending", "approved", "awaiting", "judging", "sending"];

/**
 * Says once what became of a message that nobody decided on, and of one that couldn't be sent: it
 * only goes from the pop-up otherwise. What the person decided says so itself, see Card.
 */
export function useOutcomes() {
  const gt = useGT();
  const m = useMessages();
  const say = (type: "info" | "error", outcome: string, ...about: (string | null | undefined)[]) =>
    void toastManager.add({
      type,
      title: outcome,
      description: about.filter(Boolean).join(" · "),
      timeout: 0,
      // Nobody decided, so perhaps nobody is there: it waits until somebody looks at the window.
      data: { dismissAfterVisibleMs: 10_000 },
    });
  const tellIncoming = useStableCallback((item: Incoming, now: Routed) => {
    const about = [title(item, m), item.subject] as const;
    const agent = now.routedTo ?? item.agentName;
    switch (now.routeStatus) {
      case "auto-routed":
        return say("info", gt`Sent to ${{ agent: String(agent) }} by itself`, ...about, now.reason);
      case "auto-rejected":
        return say("info", gt`Rejected by itself`, ...about, now.reason);
      case "kept":
        // Before its time a person kept it, in another window.
        if (item.deadline && item.deadline <= Date.now())
          say("info", gt`Kept in the mailbox by itself`, ...about, now.reason);
        return;
      case "failed":
        return say(
          "error",
          gt`Couldn't be delivered to ${{ agent: String(agent) }}`,
          ...about,
          // The judge's reason for this agent says nothing about the failure.
          now.reason === item.reason ? null : now.reason,
        );
    }
  });
  const tellOutgoing = useStableCallback((item: Outgoing, now: Sent) => {
    const about = [item.agentName, destination(item, m), item.subject] as const;
    if (now.status === "failed") say("error", gt`Couldn't be sent`, ...about, now.detail);
    else if (now.status === "sent" && now.auto) say("info", gt`Sent by itself`, ...about);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the engine store: a message that went by itself is only missing from its next answer
  useEffect(() => {
    let seen: unknown;
    let waiting = new Map<string, Item>();
    /** No longer waiting, and nobody told why yet. */
    const gone = new Map<string, Item>();
    async function askOutbox() {
      const asked = [...gone.values()].filter((item) => "id" in item);
      if (!asked.length) return;
      let items: readonly Sent[];
      try {
        ({ items } = await villageClient.get("gateway/outbox", Outbox));
      } catch (cause) {
        // Not reachable: again with the next answer. A refusal stays one.
        if (cause instanceof EngineRequestError) for (const item of asked) gone.delete(idOf(item));
        return;
      }
      for (const item of asked) {
        const now = items.find(({ id }) => id === item.id);
        if (now && UNDECIDED.includes(now.status)) continue;
        if (gone.delete(idOf(item)) && now) tellOutgoing(item, now);
      }
    }
    function look() {
      const { snapshot } = villageStore.getState();
      const mail = snapshot === seen ? null : mailOf(snapshot);
      seen = snapshot;
      if (!mail || mail === "unreadable") return;
      const { recent } = Option.getOrElse(decodeRecent(snapshot?.gateway), () => ({ recent: [] }));
      const now = new Map(itemsOf(mail).map((item) => [idOf(item), item]));
      for (const [id, item] of waiting) if (!now.has(id)) gone.set(id, item);
      for (const id of now.keys()) gone.delete(id);
      waiting = now;
      for (const [id, item] of gone) {
        if ("id" in item) continue;
        const routed = recent.find(({ key }) => key === item.key);
        if (routed && UNDECIDED.includes(String(routed.routeStatus))) continue;
        gone.delete(id);
        if (routed) tellIncoming(item, routed);
      }
      void askOutbox();
    }
    const unsubscribe = villageStore.subscribe(look);
    queueMicrotask(look);
    return unsubscribe;
  }, [tellIncoming, tellOutgoing]);
}
