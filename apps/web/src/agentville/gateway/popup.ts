import * as Option from "effect/Option";
import * as S from "effect/Schema";
import { useSyncExternalStore } from "react";
import { create } from "zustand";

import { villageStore } from "../village/store";
import { Mail, type Item } from "./mail";

/** The pop-up is drawn once for the whole app; the village's top bar only opens and closes it. */
export const usePopup = create<{
  readonly collapsed: boolean;
  readonly settings: boolean;
  /** Decided here, although the engine's last answer may still list them. */
  readonly decided: readonly string[];
}>(() => ({ collapsed: false, settings: false, decided: [] }));

export const idOf = (item: Item) => ("id" in item ? "out:" + item.id : "in:" + item.key);

const decode = S.decodeUnknownOption(Mail);
type Snapshot = ReturnType<typeof villageStore.getState>["snapshot"];

/** Null without a gateway, and "unreadable" when its messages have a form this page can't show. */
export function mailOf(snapshot: Snapshot) {
  if (!snapshot?.gateway) return null;
  return Option.getOrElse(decode(snapshot.gateway), () => "unreadable" as const);
}
export const itemsOf = (mail: typeof Mail.Type): readonly Item[] => [
  ...mail.awaiting,
  ...mail.outbox,
];

export function useMail() {
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  return mailOf(snapshot);
}

export function useWaiting(mail: ReturnType<typeof useMail>) {
  const decided = usePopup((state) => state.decided);
  if (!mail || mail === "unreadable") return [];
  return itemsOf(mail).filter((item) => !decided.includes(idOf(item)));
}
