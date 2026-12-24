import * as S from "effect/Schema";
import { useLayoutEffect, useState } from "react";

import { T, useGT, useMessages } from "gt-react";
import { toastManager } from "../../components/ui/toast";
import { Deliberate } from "../deliberate";
import { failureReason } from "../menu/events";
import { villageClient } from "../village/store";
import { clock, title, verdict, type Item, type Agent } from "./mail";
import { Picker } from "./Picker";

type Decision = "hold" | "approve" | "send" | "reject" | "keep";
const Result = S.Struct({
  status: S.Literals(["sent", "rejected", "kept", "failed"]),
  error: S.optionalKey(S.String),
  detail: S.optionalKey(S.String),
});
async function submit(item: Item, decision: Decision, agentId: string | null, note: string) {
  if ("id" in item && decision === "hold") {
    await villageClient.post(
      "gateway/outbox/hold",
      { id: item.id },
      S.Struct({ held: S.Literal(true) }),
    );
    return null;
  }
  return "id" in item
    ? villageClient.post("gateway/outbox/decide", { id: item.id, decision }, Result)
    : villageClient.post(
        "gateway/route/decide",
        { key: item.key, decision, agentId, comment: note },
        Result,
      );
}

function Clock({ item, active, left }: { item: Item; active: boolean; left?: number | undefined }) {
  const m = useMessages();
  const [now, setNow] = useState(Date.now);
  const timed = "id" in item ? !item.held && item.autoAt : item.deadline;
  const paused = left !== undefined;
  // Before the paint: a countdown that goes on would show the second before its pause for a moment.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a one-second countdown timer in step with the page being visible
  useLayoutEffect(() => {
    if (!active || !timed) return;
    let timer: number | undefined;
    function sync() {
      window.clearInterval(timer);
      if (document.hidden) return;
      const tick = () => {
        const time = Date.now();
        setNow(time);
        if (!paused && time >= Number(timed)) window.clearInterval(timer);
      };
      timer = window.setInterval(tick, 1000);
      tick();
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [active, timed, paused]);
  return <small className="tabular-nums text-muted-foreground">{clock(item, now, m, left)}</small>;
}

export function Card({
  item,
  agents,
  active,
  left,
  onDone,
}: {
  item: Item;
  agents: readonly Agent[];
  active: boolean;
  /** Milliseconds left on a countdown stopped by the pointer. */
  left?: number | undefined;
  onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const incoming = "id" in item ? null : item;
  const [chosen, choose] = useState(incoming?.agentId ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [held, setHeld] = useState(false);
  const agent = agents.find((a) => a.id === chosen);
  const current = "id" in item && held ? { ...item, held: true, autoAt: null } : item;
  const holdable = "id" in current && !!current.autoAt && !current.held;
  // A held message keeps the space of its Hold button: Reject doesn't slide under the pointer.
  const [hadHold] = useState(holdable);
  function decide(decision: Decision) {
    if (busy) return;
    setBusy(decision);
    setError("");
    const failed = gt`Decision failed`;
    void submit(item, decision, agent?.id ?? null, note).then(
      (result) => {
        if (result === null) {
          setHeld(true);
          setBusy("");
          return;
        }
        if (result.error || result.status === "failed") {
          setBusy("");
          setError(result.error || result.detail || failed);
          return;
        }
        onDone();
        toastManager.add({ title: outcome(decision) });
      },
      (cause: unknown) => {
        setBusy("");
        setError(failureReason(cause, m));
      },
    );
  }
  function outcome(decision: Decision) {
    if (decision === "reject") return gt`Rejected`;
    if (decision === "keep") return gt`Kept in the mailbox`;
    return incoming ? gt`Sent to ${{ agent: String(agent?.name) }}` : gt`Sent`;
  }
  return (
    <article
      role="dialog"
      aria-label={title(item, m)}
      className="flex flex-col gap-2 border-t p-3 pb-0 in-data-folded:gap-1 in-data-folded:pt-2 in-data-folded:text-xs"
    >
      <strong>{title(item, m)}</strong>
      {incoming && (
        <div className="rounded bg-muted p-2 in-data-folded:hidden">
          {verdict(incoming, m)}
          {incoming.reason && <p className="text-xs">{incoming.reason}</p>}
        </div>
      )}
      <div>{item.subject}</div>
      <pre
        tabIndex={0}
        className="max-h-50 overflow-auto rounded border bg-background p-2 font-mono text-xs whitespace-pre-wrap in-data-folded:max-h-10 in-data-folded:p-1"
      >
        {item.body}
      </pre>
      <fieldset disabled={!!busy} className="contents">
        {incoming && (
          <div className="grid gap-2 in-data-folded:hidden">
            <span>{agent ? gt`Going to ${{ agent: agent.name }}` : gt`No agent chosen yet`}</span>
            <Picker
              agents={agents}
              value={agent?.id ?? ""}
              suggested={incoming.agentId}
              onChange={choose}
            />
            <textarea
              className="rounded border p-2"
              aria-label={gt`Add a note for the agent (optional)`}
              placeholder={gt`Add a note for the agent (optional)`}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        )}
        <Clock item={current} active={active} left={left} />
        {error && (
          <p role="alert" className="text-destructive-foreground">
            {error}
          </p>
        )}
        {(busy === "send" || busy === "approve") && (
          <span role="status">
            <T>Sending…</T>
          </span>
        )}
        {/* In view as long as any of the message is: the text scrolls behind them. */}
        <div className="sticky bottom-0 flex items-center gap-3 bg-popover pb-3 in-data-folded:justify-end in-data-folded:pb-2 in-data-left:justify-start! in-data-folded:[&>:not([data-hold])]:hidden">
          <Deliberate act="send">
            <button
              type="button"
              className="rounded bg-primary px-3 py-1 text-primary-foreground disabled:opacity-50"
              disabled={!!incoming && !agent}
              onClick={() => decide(incoming ? "send" : "approve")}
            >
              {incoming ? <T>Send to agent</T> : <T>Approve and send</T>}
            </button>
          </Deliberate>
          {incoming && (
            <Deliberate act="keep">
              <button type="button" onClick={() => decide("keep")}>
                <T>Keep</T>
              </button>
            </Deliberate>
          )}
          {(holdable || hadHold) && (
            // A countdown may be about to run out, so Hold doesn't wait.
            <Deliberate act="hold" atOnce="article">
              <button
                type="button"
                data-hold=""
                className={holdable ? undefined : "invisible in-data-folded:hidden"}
                onClick={() => decide("hold")}
              >
                <T>Hold</T>
              </button>
            </Deliberate>
          )}
          <Deliberate act="reject">
            <button
              className="text-destructive-foreground"
              type="button"
              onClick={() => decide("reject")}
            >
              <T>Reject</T>
            </button>
          </Deliberate>
        </div>
      </fieldset>
    </article>
  );
}
