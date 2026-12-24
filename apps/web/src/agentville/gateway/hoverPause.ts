import * as S from "effect/Schema";
import { useEffect, useState, type RefObject } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useWorkingThreadPopout } from "../../threadPopoutStore";
import { villageClient } from "../village/store";
import type { Item, Outgoing } from "./mail";

/** The engine drops a pause it has not heard about for 6 s, so a page that goes away blocks nothing. */
const RENEW_MS = 2_000;
const IDLE = { left: {}, resumed: {} };
const Paused = S.Struct({ ok: S.Literal(true) });

interface Clocks {
  /** Milliseconds each paused message had left when its countdown stopped. */
  readonly left: Readonly<Record<string, number>>;
  /** Where a countdown goes on from, until a poll replaces the `was` it was worked out from. */
  readonly resumed: Readonly<Record<string, { readonly was: number; readonly autoAt: number }>>;
}

const running = (item: Item): item is Outgoing & { autoAt: number } =>
  "id" in item && !item.held && !!item.autoAt;

function resume(item: Outgoing, { resumed }: Clocks): Outgoing {
  const own = resumed[item.id];
  return own && own.was === item.autoAt ? { ...item, paused: false, autoAt: own.autoAt } : item;
}

/**
 * While the pointer is over `target`, the outgoing messages in it do not send by themselves. The
 * engine does the sending, so it holds the pause and this renews it.
 */
export function useHoverPause(target: RefObject<HTMLElement | null>, items: readonly Item[]) {
  const [hovering, hover] = useState(false);
  const [clocks, setClocks] = useState<Clocks>(IDLE);
  // The pop-up moves to the window the person works in, and the pointer does not come along.
  const popout = useWorkingThreadPopout();
  const outgoing = items.filter(running);
  const ids = outgoing.map((item) => item.id);
  const waiting = ids.join(" ");

  const goOn = useStableCallback(() => {
    const now = Date.now();
    setClocks((old) => ({
      left: {},
      resumed: Object.fromEntries(
        outgoing.flatMap((item) => {
          const left = old.left[item.id];
          if (left !== undefined) return [[item.id, { was: item.autoAt, autoAt: now + left }]];
          const own = old.resumed[item.id];
          return own ? [[item.id, own]] : [];
        }),
      ),
    }));
  });
  const post = useStableCallback((paused: boolean) =>
    ids.length
      ? villageClient.post("gateway/outbox/pause", { ids, paused }, Paused)
      : Promise.resolve(null),
  );
  const renew = useStableCallback((current: () => boolean) => {
    const now = Date.now();
    const left = Object.fromEntries(
      outgoing.map((item) => [item.id, Math.max(0, Number(resume(item, clocks).autoAt) - now)]),
    );
    void post(true).then(
      () => {
        if (current()) setClocks((old) => ({ ...old, left: { ...left, ...old.left } }));
      },
      // Unlike legacy, a pause the engine did not take is not shown: the message still sends itself.
      () => {
        if (current()) goOn();
      },
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- native listeners: React misses the leave when the card under the pointer goes away
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    const events = new AbortController();
    const doc = popout?.window.document ?? document;
    // A tap has no leave, so touch never pauses.
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && !doc.hidden) hover(true);
    };
    const options = { signal: events.signal };
    element.addEventListener("pointerenter", enter, options);
    element.addEventListener("pointermove", enter, options);
    element.addEventListener("pointerleave", () => hover(false), options);
    doc.addEventListener(
      "visibilitychange",
      () => {
        if (doc.hidden) hover(false);
      },
      options,
    );
    return () => {
      events.abort();
      hover(false);
    };
  }, [target, popout]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renews the engine's pause on a timer, and at once when a message arrives under the pointer
  useEffect(() => {
    if (!hovering || !waiting) return;
    let current = true;
    const tick = () => renew(() => current);
    tick();
    const timer = window.setInterval(tick, RENEW_MS);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [hovering, waiting, renew]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the engine to go on when the pointer leaves or the pop-up closes
  useEffect(() => {
    if (!hovering) return;
    return () => {
      goOn();
      // The engine ends the pause by itself if this is lost.
      void post(false).catch(() => {});
    };
  }, [hovering, goOn, post]);

  return {
    hovering,
    /** The message with its countdown where this page last put it. */
    shown: (item: Item) => ("id" in item ? resume(item, clocks) : item),
    left: (item: Item) => ("id" in item ? clocks.left[item.id] : undefined),
  };
}
