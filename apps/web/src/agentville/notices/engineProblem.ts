/**
 * Why the engine doesn't run, and the one thing to do about it. Every place that shows it asks here:
 * the village, the list and the notices on the other pages.
 */
import { EngineStatus } from "@t3tools/agentville-contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { mSource, msg, useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { villageClient, villageStore } from "../village/store";
import { noteOutage, takeSince } from "./outage";

const ASK_AGAIN_MS = 5_000;
/** An engine may take this long to start, so before that there is no reason to show. */
const STARTING_MS = 30_000;

export interface EngineProblem {
  /** Another cause has another id. */
  readonly id: string;
  readonly title: string;
  readonly step: string;
  /** An engine says so itself, so there is one to miss even if it never answered here. */
  readonly fromEngine: boolean;
}

const decodeHolder = Schema.decodeUnknownOption(Schema.Struct({ pid: Schema.Number }));

/** Null when the status names no cause we know; the engine's own words are never shown. */
export function engineProblem(
  { engine, health, portHolder }: EngineStatus,
  resolve: MessageResolver = mSource,
): EngineProblem | null {
  if (engine?.state === "refused") {
    const { code, holder } = engine.refusal ?? {};
    if (code === "locked") {
      const pid = Option.getOrUndefined(decodeHolder(holder))?.pid;
      return {
        id: `locked:${pid ?? ""}`,
        title:
          pid === undefined
            ? resolve(msg("Another Agentville engine is already running."))
            : resolve(
                msg`Another Agentville engine is already running (process ${{ pid: String(pid) }}).`,
              ),
        step: resolve(msg("Quit that one. This engine then starts by itself.")),
        fromEngine: true,
      };
    }
    if (code === "newer-data")
      return {
        id: "newer-data",
        title: resolve(msg("A newer version of Agentville wrote this data.")),
        step: resolve(msg("Update Agentville Code, then restart its engine.")),
        fromEngine: true,
      };
    return null;
  }
  if (!portHolder) return null;
  const { name, pid } = portHolder;
  const port = String(portHolder.port);
  const id = `port:${pid ?? ""}`;
  if (pid === null)
    return {
      id,
      title: resolve(msg`Another program has port ${{ port }}, which the Agentville engine needs.`),
      step: resolve(msg("Quit that program. The engine then starts by itself.")),
      fromEngine: false,
    };
  const program = name
    ? resolve(msg`${{ name }} (process ${{ pid: String(pid) }})`)
    : resolve(msg`process ${{ pid: String(pid) }}`);
  return health === "refused"
    ? {
        id,
        title: resolve(
          msg`Another program has port ${{ port }}, which the Agentville engine needs.`,
        ),
        step: resolve(msg`Quit ${{ program }}. The engine then starts by itself.`),
        fromEngine: false,
      }
    : {
        // It may be the engine itself, busy or stuck.
        id,
        title: resolve(msg`The program on port ${{ port }} doesn't answer: ${{ program }}.`),
        step: resolve(
          msg("If it isn't the Agentville engine, quit it. The engine then starts by itself."),
        ),
        fromEngine: false,
      };
}

/** Our server's status once an engine had time to start, asked while something subscribes. */
function createStatusStore() {
  let last: EngineStatus | null = null;
  let shown: EngineStatus | null = null;
  let failingSince: number | null = null;
  let asking: AbortController | undefined;
  const listeners = new Set<() => void>();
  async function ask({ signal }: AbortController) {
    while (!signal.aborted) {
      if (document.visibilityState !== "hidden") {
        const next = await villageClient.get("_status", EngineStatus, { signal }).catch(() => null);
        if (signal.aborted) return;
        const ok = next?.health === "ok";
        const back = ok && last?.health !== "ok";
        last = next;
        const since = takeSince();
        failingSince = ok ? null : (failingSince ?? since ?? Date.now());
        noteOutage({ since: failingSince });
        // By itself, the list may wait up to a minute before it looks again. Its answer ends what is
        // shown; without the reason, that would first say for a moment that nobody answers.
        if (back) villageStore.refresh();
        else {
          const waited = failingSince !== null && Date.now() - failingSince >= STARTING_MS;
          shown = waited ? next : null;
          for (const listener of listeners) listener();
        }
      }
      await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
    }
  }
  return {
    getState: () => shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      if (!asking) void ask((asking = new AbortController()));
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        asking?.abort();
        asking = undefined;
        last = shown = failingSince = null;
        noteOutage({ since: null });
      };
    },
  };
}
const statusStore = createStatusStore();
const idle = () => () => {};
const none = () => null;

/** What keeps the engine from running, or null when nobody knows. Asks only while `failing`. */
export function useEngineProblem(failing: boolean) {
  const m = useMessages();
  const status = useSyncExternalStore(
    failing ? statusStore.subscribe : idle,
    failing ? statusStore.getState : none,
  );
  return status && engineProblem(status, m);
}
