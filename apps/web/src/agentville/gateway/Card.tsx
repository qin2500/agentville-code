import * as S from "effect/Schema";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { T } from "gt-react";
import { toastManager } from "../../components/ui/toast";
import { villageClient, villageStore } from "../village/store";
import { clock, destination, Mail, verdict, type Item, type Agent } from "./mail";
import { Picker } from "./Picker";

const readMail = S.decodeUnknownSync(Mail);
export function idOf(item: Item) {
  return "id" in item ? "out:" + item.id : "in:" + item.key;
}
export function title(item: Item) {
  return "id" in item
    ? `${item.agentName} wants to send ${destination(item)}`
    : `Message from ${item.from}`;
}

function Clock({ item, active }: { item: Item; active: boolean }) {
  const [now, setNow] = useState(Date.now);
  const timed = "id" in item ? !item.held && item.autoAt : item.deadline;
  useEffect(() => {
    if (!active || !timed) return;
    let timer: number | undefined;
    function sync() {
      window.clearInterval(timer);
      if (document.hidden) return;
      const tick = () => {
        const time = Date.now();
        setNow(time);
        if (time >= Number(timed)) window.clearInterval(timer);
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
  }, [active, timed]);
  return <small className="tabular-nums text-muted-foreground">{clock(item, now)}</small>;
}

export function Card({
  item,
  agents,
  active,
  onDone,
}: {
  item: Item;
  agents: readonly Agent[];
  active: boolean;
  onDone: () => void;
}) {
  const incoming = "id" in item ? null : item;
  const [chosen, choose] = useState(incoming?.agentId ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [held, setHeld] = useState(false);
  const agent = agents.find((a) => a.id === chosen);
  const current = "id" in item && held ? { ...item, held: true, autoAt: null } : item;
  async function decide(decision: "hold" | "approve" | "send" | "reject" | "keep") {
    if (busy) return;
    setBusy(decision);
    setError("");
    try {
      if ("id" in item && decision === "hold") {
        await villageClient.post(
          "gateway/outbox/hold",
          { id: item.id },
          S.Struct({ held: S.Literal(true) }),
        );
        setHeld(true);
        setBusy("");
        return;
      }
      const payload =
        "id" in item
          ? { id: item.id, decision }
          : { key: item.key, decision, agentId: agent?.id ?? null, comment: note };
      const result = await villageClient.post(
        incoming ? "gateway/route/decide" : "gateway/outbox/decide",
        payload,
        S.Struct({
          status: S.Literals(["sent", "rejected", "kept", "failed"]),
          error: S.optionalKey(S.String),
          detail: S.optionalKey(S.String),
        }),
      );
      if (result.error || result.status === "failed")
        throw new Error(result.error || result.detail || "Decision failed");
      onDone();
      toastManager.add({
        title:
          decision === "reject"
            ? "Rejected"
            : decision === "keep"
              ? "Kept in the mailbox"
              : incoming
                ? `Sent to ${agent?.name}`
                : "Sent",
      });
    } catch (e) {
      setBusy("");
      setError(
        e instanceof TypeError
          ? "The Agentville server isn't reachable."
          : e instanceof Error
            ? e.message
            : "Decision failed",
      );
    }
  }
  return (
    <article role="dialog" aria-label={title(item)} className="grid gap-2 border-t p-3">
      <strong>{title(item)}</strong>
      {incoming && (
        <div className="rounded bg-muted p-2">
          {verdict(incoming)}
          {incoming.reason && <p className="text-xs">{incoming.reason}</p>}
        </div>
      )}
      <div>{item.subject}</div>
      <pre
        tabIndex={0}
        className="max-h-50 overflow-auto rounded border bg-background p-2 font-mono text-xs whitespace-pre-wrap"
      >
        {item.body}
      </pre>
      <fieldset disabled={!!busy} className="grid min-w-0 gap-2">
        {incoming && (
          <>
            <span>{agent ? `Going to ${agent.name}` : "No agent chosen yet"}</span>
            <Picker
              agents={agents}
              value={agent?.id ?? ""}
              suggested={incoming.agentId}
              onChange={choose}
            />
            <textarea
              className="rounded border p-2"
              aria-label="Add a note for the agent (optional)"
              placeholder="Add a note for the agent (optional)"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </>
        )}
        <Clock item={current} active={active} />
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {(busy === "send" || busy === "approve") && (
          <span role="status">
            <T>Sending…</T>
          </span>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="rounded bg-primary px-3 py-1 text-primary-foreground disabled:opacity-50"
            disabled={!!incoming && !agent}
            onClick={() => void decide(incoming ? "send" : "approve")}
          >
            {incoming ? <T>Send to agent</T> : <T>Approve and send</T>}
          </button>
          {incoming ? (
            <button type="button" onClick={() => void decide("keep")}>
              <T>Keep</T>
            </button>
          ) : (
            "id" in current &&
            !!current.autoAt &&
            !current.held && (
              <button type="button" onClick={() => void decide("hold")}>
                <T>Hold</T>
              </button>
            )
          )}
          <button className="text-destructive" type="button" onClick={() => void decide("reject")}>
            <T>Reject</T>
          </button>
        </div>
      </fieldset>
    </article>
  );
}

export function useMail() {
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  const gateway = snapshot?.gateway;
  return useMemo(() => (gateway ? readMail(gateway) : null), [gateway]);
}
