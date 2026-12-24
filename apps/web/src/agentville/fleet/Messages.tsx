import { EngineRequestError } from "@t3tools/agentville-client";
import { useGT, useMessages } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DialogTitle } from "../../components/ui/dialog";
import { useStableCallback } from "../../hooks/useStableCallback";
import { Deliberate } from "../deliberate";
import { api, broadcast, type Recipient, type Result, type Snapshot } from "./api";
import { Outcome, toggle } from "./shared";
import { useKept } from "../kept";
import { failureReason } from "../menu/events";

type Preview = { confirm: string; text: string; sent: string; recipients: Recipient[] };
const empty = { name: "", rank: [] as string[], status: [] as string[], project: [] as string[] };
const ranks = ["boss", "lead", "sub", "solo"];

export function Messages({
  snapshot,
  single,
  onStepBack,
}: {
  snapshot: Snapshot;
  single: boolean;
  /** Gets the way back from the review, for Escape: it would close the dialog and lose the text. */
  onStepBack: (back: (() => void) | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const message = useRef<HTMLTextAreaElement>(null);
  // With the text goes who it was for: it must not come back addressed to more people, so a text
  // for one agent stays out of the message to many.
  const kept = single ? "message:one:" : "message:many:";
  const [filters, setFilters] = useKept(kept + "filters", empty);
  const [excluded, setExcluded] = useKept<string[]>(kept + "excluded", []);
  const [target, setTarget] = useKept(kept + "target", "");
  const [text, setText] = useKept(kept + "text", "");
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, Result>>();
  const [error, setError] = useState("");
  const blocked = snapshot.fleet?.blocked;
  const agents = snapshot.agents
    .filter((a) => !a.hidden)
    .map((a) => ({
      ...a,
      rank: a.role,
      project: a.project || "unknown",
      status:
        a.bucket !== "stalled"
          ? a.bucket
          : a.severity === "error"
            ? "error"
            : a.prompt
              ? "prompt"
              : "stalled",
      why: a.self ? gt`This is the session Agentville is running in.` : a.messageWhy,
    }))
    .sort(
      (a, b) =>
        ranks.indexOf(a.rank) - ranks.indexOf(b.rank) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
  const groups = ["rank", "status", "project"] as const;
  const options = {
    rank: ranks,
    status: ["error", "prompt", "stalled", "waiting", "building", "resting"],
    project: [...new Set(agents.map((a) => a.project))].sort(),
  };
  const labels: Record<string, string> = {
    boss: gt`Boss`,
    lead: gt`Lead`,
    sub: gt`Sub`,
    solo: gt`Solo`,
    error: gt`Error`,
    prompt: gt`Needs a click`,
    stalled: gt`Needs you`,
    waiting: gt`Waiting`,
    building: gt`Building`,
    resting: gt`Resting`,
  };
  const matches = agents.filter(
    (a) =>
      a.name.toLowerCase().includes(filters.name.trim().toLowerCase()) &&
      groups.every((k) => !filters[k].length || filters[k].includes(a[k])),
  );
  const eligible = matches.filter((a) => !a.why);
  const off = matches.filter((a) => a.why);
  const ids = eligible
    .map((a) => a.id)
    .filter((id) => (single ? target === id : !excluded.includes(id)))
    .sort();
  const changed =
    preview && JSON.stringify(ids) !== JSON.stringify(preview.recipients.map((a) => a.id).sort());
  async function review() {
    setPreview(undefined);
    if (!ids.length) return setError(gt`Pick at least one agent who can receive it.`);
    if (ids.length > 50) return setError(gt`Select at most 50 agents.`);
    if (!text.trim()) return setError(gt`Write the message first.`);
    if (blocked || busy) return;
    setBusy(true);
    setError("");
    try {
      if (single) {
        const p = await api<Recipient & Omit<Preview, "recipients">>("message/preview", {
          id: ids[0],
          text,
        });
        setPreview({ ...p, recipients: [{ id: p.id, name: p.name }] });
      } else setPreview(await api<Preview>("broadcast/preview", { ids, text }));
    } catch (e) {
      setError(failureReason(e, m));
    }
    setBusy(false);
  }
  async function send() {
    if (
      !preview ||
      changed ||
      blocked ||
      busy ||
      results ||
      !preview.confirm ||
      preview.text !== text
    )
      return;
    setBusy(true);
    setError("");
    const update = (r: Result) => setResults((old) => ({ ...old, [r.id]: r }));
    setResults({});
    try {
      const confirm = preview.confirm;
      if (single) update(await api<Result>("message/send", { confirm }));
      else
        await broadcast(
          { confirm, ids: preview.recipients.map((r) => r.id), text: preview.text },
          update,
        );
      setText("");
      setFilters(empty);
      setExcluded([]);
      setTarget("");
    } catch (e) {
      setError(failureReason(e, m));
      if (e instanceof EngineRequestError) {
        setResults(undefined);
        if (e.status === 409) setPreview(undefined);
      }
    }
    setBusy(false);
  }
  function back() {
    flushSync(() => {
      setPreview(undefined);
      setError("");
    });
    message.current?.focus();
  }
  const reviewing = !!preview && !results;
  const goBack = useStableCallback(back);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the dialog is outside this component and asks it what Escape means
  useLayoutEffect(() => {
    if (!reviewing) return;
    onStepBack(goBack);
    return () => onStepBack(null);
  }, [reviewing, goBack, onStepBack]);
  const n = ids.length;
  const delivered = Object.values(results ?? {}).filter((r) => r.status === "delivered").length;
  const count = preview?.recipients.length ?? 0;
  const tally = (status: string) =>
    Object.values(results ?? {}).filter((r) => r.status === status).length;
  const unconfirmed = tally("sent-unconfirmed");
  const failed = tally("failed");
  const skipped = tally("skipped");
  const summary = [
    unconfirmed && gt`${{ unconfirmed }} sent without a receipt`,
    failed && gt`${{ failed }} failed`,
    skipped && gt`${{ skipped }} skipped`,
  ].filter(Boolean);
  return (
    <>
      <DialogTitle aria-live="polite">
        {results
          ? busy
            ? gt`Sending…`
            : gt`Delivered to ${{ delivered }} of ${{ count }}`
          : preview
            ? count === 1
              ? gt`Send this to 1 agent?`
              : gt`Send this to ${{ count }} agents?`
            : single
              ? gt`Message one agent`
              : gt`Message agents`}
      </DialogTitle>
      {blocked && <p role="alert">{blocked}</p>}
      {error && <p role="alert">{error}</p>}
      {!single && !preview && !results && (
        <p>{gt`Sends one message straight into each chosen agent’s session. You’ll see exactly what arrives, and who gets it, before anything is sent.`}</p>
      )}
      {preview ? (
        <>
          {!results && <p>{gt`Each one gets exactly this, once, in its session:`}</p>}
          <pre>{preview.sent}</pre>
          {results && !busy && !single && (
            <p>{summary.length ? `${summary.join(" · ")}.` : gt`Every agent recorded it.`}</p>
          )}
          <ul aria-live="polite">
            {preview.recipients.map((r) => (
              <li key={r.id}>
                {snapshot.agents.find((a) => a.id === r.id)?.name ?? r.name} <small>{r.id}</small>{" "}
                {results &&
                  (results[r.id] ? (
                    <Outcome result={results[r.id]!} />
                  ) : busy ? (
                    gt`Queued`
                  ) : (
                    gt`Unknown`
                  ))}
              </li>
            ))}
          </ul>
          {!results && (
            <>
              <button onClick={back}>{gt`Back`}</button>
              {changed ? (
                <>
                  <p role="alert">{gt`Recipients changed. Review the list again.`}</p>
                  <button onClick={review}>{gt`Review again`}</button>
                </>
              ) : (
                <Deliberate act={preview.confirm}>
                  <button data-primary="" disabled={!!blocked} onClick={send}>
                    {count === 1 ? gt`Send to 1 agent` : gt`Send to ${{ count }} agents`}
                  </button>
                </Deliberate>
              )}
            </>
          )}
        </>
      ) : (
        <fieldset
          disabled={busy}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void review();
            }
          }}
        >
          <input
            type="search"
            aria-label={gt`Name contains`}
            placeholder={gt`Name contains`}
            value={filters.name}
            onChange={(e) => setFilters({ ...filters, name: e.target.value })}
          />
          <button
            aria-pressed={!filters.name && groups.every((k) => !filters[k].length)}
            onClick={() => setFilters(empty)}
          >{gt`Everyone`}</button>
          {groups.map((k) => (
            <div key={k}>
              {options[k].map((v) => (
                <button
                  key={v}
                  aria-pressed={filters[k].includes(v)}
                  onClick={() => setFilters({ ...filters, [k]: toggle(filters[k], v) })}
                >
                  {k === "project" ? v : labels[v]} · {agents.filter((a) => a[k] === v).length}
                </button>
              ))}
            </div>
          ))}
          <p aria-live="polite">
            {n === 0
              ? gt`Nobody will get it yet`
              : n === 1
                ? gt`1 agent will get it`
                : gt`${{ n }} agents will get it`}
          </p>
          <div className="max-h-52 overflow-auto">
            {eligible.map((a) => (
              <label key={a.id}>
                <input
                  type={single ? "radio" : "checkbox"}
                  name="recipient"
                  checked={ids.includes(a.id)}
                  onChange={() => (single ? setTarget(a.id) : setExcluded(toggle(excluded, a.id)))}
                />
                {a.name}{" "}
                <small>
                  {a.project} · {labels[a.rank]} · {labels[a.status]}
                </small>
              </label>
            ))}
          </div>
          {!!off.length && (
            <details>
              <summary>
                {gt`Unavailable`} ({off.length})
              </summary>
              {off.map((a) => (
                <p key={a.id}>
                  {a.name} · {a.why}
                </p>
              ))}
            </details>
          )}
          <label>
            {gt`Message`}
            <textarea
              ref={message}
              rows={5}
              maxLength={8000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <small>{text.length} / 8000</small>{" "}
          <button data-primary="" disabled={!!blocked} onClick={review}>{gt`Review`}</button>
        </fieldset>
      )}
    </>
  );
}
