/**
 * Opening an agent clears its notice: optimistically here, then on the server. The notice just read
 * stays available (`held`) while that agent is the open one, so its row can show it in full.
 */
import type { Agent, AgentsState } from "@t3tools/agentville-client";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { villageClient, villageStore } from "../village/store";
import { maskClearedNotices } from "./notice";

type AgentsSnapshot = NonNullable<AgentsState["snapshot"]>;
type Notice = NonNullable<Agent["notice"]>;

interface NoticeState {
  /** `at` of each notice cleared here. */
  readonly cleared: Map<string, number>;
  /** The notice just read, by the open agent's id. */
  readonly held: { readonly id: string; readonly notice: Notice } | null;
}

export const useNoticeStore = create<NoticeState>(() => ({ cleared: new Map(), held: null }));

const ClearReply = Schema.Struct({ ok: Schema.Boolean });

/** Call when the user opens an agent (select, activate or its terminal). Idempotent. */
export function openAgentNotice(id: string) {
  const { cleared, held } = useNoticeStore.getState();
  const notice = villageStore.getState().snapshot?.agents.find((a) => a.id === id)?.notice;
  if (!notice || cleared.get(id) === notice.at) {
    if (held && held.id !== id) useNoticeStore.setState({ held: null });
    return;
  }
  useNoticeStore.setState({
    cleared: new Map(cleared).set(id, notice.at),
    held: { id, notice },
  });
  // A failed clear is not retried: the notice comes back with the next new one, as in legacy.
  void villageClient.post("notify/clear", { id }, ClearReply).catch(() => undefined);
}

/** The snapshot as the user should see it: cleared notices already gone. */
export function visibleSnapshot(snapshot: AgentsSnapshot): AgentsSnapshot {
  // Entries only drop out of the map here, which changes nothing anyone sees: nothing to publish.
  return maskClearedNotices(snapshot, useNoticeStore.getState().cleared);
}
