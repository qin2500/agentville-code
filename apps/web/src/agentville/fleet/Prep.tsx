import { useEffect, useState } from "react";
import { useGT, useMessages } from "gt-react";
import { EngineRequestError } from "@t3tools/agentville-client";
import { Deliberate } from "../deliberate";
import { failureReason } from "../menu/events";
import { api, type Snapshot, type Recipient, type Result } from "./api";
import { Copy, Outcome, toggle } from "./shared";

export type Action = "offline" | "reboot" | "resume" | "continue" | "commands";
type Plan = {
  confirm: string;
  blocked: string;
  template: string;
  targets: (Recipient & {
    role: string;
    project: string;
    reason?: string;
    problem: string;
    reach: { command?: string };
    text: string;
  })[];
  relayed: (Recipient & { rootId: string; viaId: string })[];
  excluded: { hidden: number; resting: number };
  commands: { name: string; command: string }[];
};

export function Prep({ kind, fleet }: { kind: Action; fleet: NonNullable<Snapshot["fleet"]> }) {
  const gt = useGT();
  const m = useMessages();
  const action = kind === "commands" ? "resume" : kind;
  const key = "agentville.fleet." + action;
  const editable = action !== "continue" && kind !== "commands";
  const [draft, setDraft] = useState(() => ({
    text: editable ? (localStorage.getItem(key) ?? undefined) : undefined,
  }));
  const { text } = draft;
  const [plan, setPlan] = useState<Plan>();
  const [checked, setChecked] = useState<string[]>();

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>();
  const [prep] = useState(() => (action === "resume" ? fleet.pending?.ids : undefined));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel the debounce timer and discard stale previews when the draft changes or the dialog closes.
  useEffect(() => {
    let active = true;
    const timer = setTimeout(
      () => {
        void api<Plan>("fleet/preview", { action, text: draft.text })
          .then((p) => {
            if (!active) return;
            setPlan(p);
            setChecked(
              (previous) =>
                previous ??
                p.targets
                  .filter((t) => !t.problem && (!prep || prep.includes(t.id)))
                  .map((t) => t.id),
            );
          })
          .catch((e) => {
            if (active) setError(failureReason(e, m));
          });
      },
      draft.text === undefined ? 0 : 400,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [action, draft, prep, m]);
  function edit(value?: string) {
    setPlan(undefined);
    setError("");
    setDraft({ text: value });
    try {
      if (value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* Editing still works without storage. */
    }
  }
  const ids =
    plan?.targets.filter((t) => !t.problem && checked?.includes(t.id)).map((t) => t.id) ?? [];
  const blocked = plan?.blocked || fleet.blocked;
  async function send() {
    if (
      !plan?.confirm ||
      busy ||
      results ||
      blocked ||
      !ids.length ||
      kind === "commands" ||
      !(text ?? plan.template).trim()
    )
      return;
    setBusy(true);
    setError("");
    try {
      const out = await api<{ results: Result[] }>("fleet/send", {
        action,
        confirm: plan.confirm,
        ids,
      });
      setResults(out.results);
    } catch (e) {
      if (e instanceof EngineRequestError && e.status === 409) {
        setPlan(undefined);
        setDraft({ text });
        setError(gt`Preview expired. Check the refreshed messages before sending again.`);
      } else setError(failureReason(e, m));
    }
    setBusy(false);
  }
  const pending = fleet.pending;
  const commands = plan?.commands ?? [];
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {kind !== "commands" && !results && (
        <>
          {blocked && <p role="alert">{blocked}</p>}
          {pending && action !== "resume" && action !== pending.kind && (
            <p role="alert">
              {gt`This replaces the pending prep. Those agents will no longer be grouped for Resume.`}{" "}
              {pending.kind} · {pending.ids.length}
            </p>
          )}
          {editable && (
            <>
              <label>
                {gt`Message`}
                <textarea
                  rows={7}
                  disabled={busy}
                  maxLength={8000}
                  value={text ?? plan?.template ?? ""}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
              <code>{"{name} · {notePath} · {project}"}</code>{" "}
              <button disabled={busy} onClick={() => edit()}>{gt`Reset to default`}</button>
            </>
          )}
        </>
      )}
      {!plan &&
        (error ? (
          <button
            onClick={() => {
              setError("");
              setDraft({ text });
            }}
          >{gt`Try again`}</button>
        ) : (
          <p role="status">{gt`Composing messages…`}</p>
        ))}
      {plan && kind !== "commands" && (
        <>
          {results ? (
            <p role="status">
              {gt`Delivered`} · {results.filter((r) => r.status === "delivered").length} /{" "}
              {results.length}
            </p>
          ) : (
            <p>
              {gt`Selected`} · {ids.length} · {gt`Resting`} {plan.excluded.resting} · {gt`Hidden`}{" "}
              {plan.excluded.hidden}
            </p>
          )}
          {plan.targets.map((t) => {
            const result = results?.find((r) => r.id === t.id);
            if (results && !result) return null;
            const relays = plan.relayed.filter((r) => r.rootId === t.id);
            return (
              <section className="border-t py-2" key={t.id}>
                <label>
                  <input
                    type="checkbox"
                    disabled={busy || !!t.problem || !!results}
                    checked={ids.includes(t.id)}
                    onChange={() => setChecked(toggle(checked ?? [], t.id))}
                  />
                  {t.name}{" "}
                  <small>
                    {t.role} · {t.project} {t.reason}
                  </small>
                </label>
                {prep && !prep.includes(t.id) && <small>{gt`Not in the last prep`}</small>}
                {result && <Outcome result={result} />}
                {t.problem && (
                  <p>
                    {t.problem}{" "}
                    {t.reach.command && (
                      <>
                        <code>{t.reach.command}</code>
                        <Copy text={t.reach.command} />
                      </>
                    )}
                  </p>
                )}
                {!!relays.length && (
                  <p>
                    {gt`Relays to`} {relays.map((r) => r.name).join(", ")}
                  </p>
                )}
                <details>
                  <summary>{gt`Show message`}</summary>
                  <pre>{t.text}</pre>
                </details>
              </section>
            );
          })}
          {!results && (
            <Deliberate act={action}>
              <button
                data-primary=""
                disabled={busy || !!blocked || !ids.length || !(text ?? plan.template).trim()}
                onClick={send}
              >
                {busy ? gt`Sending…` : action === "continue" ? gt`Send “continue”` : gt`Send`} (
                {ids.length})
              </button>
            </Deliberate>
          )}
        </>
      )}
      {plan && (kind === "commands" || (results && action === "reboot")) && (
        <>
          <h3>{gt`Run these yourself after reboot`}</h3>
          {commands.map((c) => (
            <p key={c.command}>
              {c.name} <code>{c.command}</code> <Copy text={c.command} />
            </p>
          ))}
          {!!commands.length && <Copy text={commands.map((c) => c.command).join("\n")} />}
        </>
      )}
    </>
  );
}
