/**
 * The account notice (`accountNotice` in the agents snapshot: a free reset about to end unused).
 * The Account button is marked until its menu is opened, which shows the message and clears it.
 */
import type { AgentsStore } from "@t3tools/agentville-client";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import { useEffect, useState, useSyncExternalStore } from "react";

import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { villageClient, villageStore } from "../village/store";

/** The notification id the engine keeps the notice under: no agent has it. */
export const ACCOUNT_NOTICE_ID = "agentville:free-reset";

const ClearReply = Schema.Struct({ ok: Schema.Boolean });

// For the life of the page, as in legacy: a remount never repeats the toast or a notice already read.
let readAt = 0;
let toastedAt = 0;

export function useAccountNotice(
  menuOpen: boolean,
  openMenu: () => void,
  store: AgentsStore = villageStore,
) {
  const gt = useGT();
  const [shown, setShown] = useState("");
  const at = useSyncExternalStore(
    store.subscribe,
    () => store.getState().snapshot?.accountNotice?.at ?? 0,
  );
  const unread = at > readAt;

  const announce = useStableCallback(() => {
    const notice = store.getState().snapshot?.accountNotice;
    if (!notice || notice.at <= readAt || notice.at === toastedAt) return;
    toastedAt = notice.at;
    toastManager.add({
      type: "info",
      title: notice.message,
      timeout: 60_000,
      actionProps: { children: gt`Accounts`, onClick: openMenu },
    });
  });

  /** Opening the menu takes the notice: shown there, and cleared like an agent's. */
  const take = useStableCallback(() => {
    const notice = store.getState().snapshot?.accountNotice;
    if (!notice || notice.at <= readAt) {
      setShown("");
      return;
    }
    readAt = notice.at;
    setShown(notice.message);
    // A failed clear is not retried: the next new notice marks the button again, as in legacy.
    void villageClient
      .post("notify/clear", { id: ACCOUNT_NOTICE_ID }, ClearReply)
      .catch(() => undefined);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- toasts a notice once when a poll of the external store first carries it
  useEffect(() => {
    if (at) announce();
  }, [at, announce]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the menu has several ways to open; each takes the notice once
  useEffect(() => {
    if (menuOpen) take();
  }, [menuOpen, take]);

  return { notice: shown, noticeUnread: unread && !menuOpen };
}
