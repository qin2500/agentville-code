import {
  createEngineClient,
  EngineRequestError,
  type EngineSchema,
} from "@t3tools/agentville-client";
import { msg, useMessages } from "gt-react";
import { useEffect, useState } from "react";
import type { MessageResolver } from "../../i18n/messages";
import { engineFetch, ServerUnreachableError } from "../engineFetch";
import { failureReason } from "../menu/events";

const baseUrl = "/api/agentville";
const request: typeof fetch = (path, init) => engineFetch(String(path), init);
export const engine = createEngineClient({ baseUrl, fetch: request });

export async function updateAccount(
  id: string,
  change: { lowPriority: boolean } | { weeklyReserve: number } | { quarantine: boolean },
) {
  const path = "accounts/" + encodeURIComponent(id);
  const result = await request(baseUrl + "/" + path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!result.ok)
    throw new EngineRequestError(path, result.status, await result.json().catch(() => null));
}

/** With the engine off, every section has this under its heading at once: one plain sentence. */
export function whyUnread(error: unknown, m: MessageResolver) {
  if (
    error instanceof ServerUnreachableError ||
    (error instanceof EngineRequestError && error.status === 503)
  )
    return m(msg("Couldn't reach the Agentville engine."));
  return m(msg`Couldn't load this: ${{ reason: failureReason(error, m) }}`);
}

/** `error`: why it couldn't be read, until it can. `unsaved`: what the last save came to. */
export function useReading<A>(
  path: string,
  schema: EngineSchema<A>,
  interval: number | ((data: A) => number) = 0,
) {
  const [data, setData] = useState<A>();
  const [cause, setCause] = useState<unknown>();
  const m = useMessages();
  const [mutation, setMutation] = useState({ saving: false, unsaved: "" });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to the visible engine view and cancel stale reads during writes.
  useEffect(() => {
    if (mutation.saving) return;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    async function refresh() {
      window.clearTimeout(timer);
      controller?.abort();
      if (document.visibilityState === "hidden") return;
      controller = new AbortController();
      const { signal } = controller;
      let delay = typeof interval === "number" ? interval : 5000;
      try {
        const value = await engine.get(path, schema, { signal });
        if (signal.aborted) return;
        setData(value);
        setCause(undefined);
        if (typeof interval === "function") delay = interval(value);
      } catch (e) {
        if (signal.aborted) return;
        setCause(e);
        delay = delay || 15000;
      }
      if (delay) timer = window.setTimeout(refresh, delay);
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [path, schema, interval, mutation]);
  async function save(write: () => Promise<unknown>, failed: (reason: string) => string) {
    setMutation({ saving: true, unsaved: "" });
    try {
      await write();
      setMutation({ saving: false, unsaved: "" });
    } catch (e) {
      setMutation({ saving: false, unsaved: failed(failureReason(e, m)) });
    }
  }
  return { data, error: cause === undefined ? "" : whyUnread(cause, m), ...mutation, save };
}
