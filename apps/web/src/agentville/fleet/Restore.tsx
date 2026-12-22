import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { api, type Recipient, type Result } from "./api";
import { Copy, Outcome, toggle } from "./shared";

type Job = Recipient & { project: string; important: boolean; crown: boolean };
type Lost = {
  blocked: string;
  jobs: Job[];
  sessions: (Job & { command: string })[];
  codex: (Job & { note: string })[];
  excluded: Record<string, number>;
};
type Preview = {
  confirm: string;
  blocked: string;
  sendBlocked: string;
  jobs: (Job & {
    command: string;
    fallback: { command?: string; unavailable?: string; envKeys?: string[] };
  })[];
  message: { to: string[]; text: string } | null;
};

export function Restore() {
  const gt = useGT();
  const [lost, setLost] = useState<Lost>();
  const [checked, setChecked] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [out, setOut] = useState<{ results: Result[]; messages: Result[] }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the lost-job request scoped to the open restore dialog and discard late responses.
  useEffect(() => {
    let active = true;
    void api<Lost>("restore")
      .then((data) => {
        if (active) {
          setLost(data);
          setChecked(data.jobs.map((j) => j.id));
        }
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, []);
  async function review() {
    if (!lost || lost.blocked || !checked.length || busy) return;
    setBusy(true);
    setError("");
    try {
      setPreview(await api<Preview>("restore/preview", { ids: checked }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function run() {
    if (!preview?.confirm || preview.blocked || !preview.jobs.length || busy || out) return;
    setBusy(true);
    setError("");
    try {
      setOut(
        await api<{ results: Result[]; messages: Result[] }>("restore/run", {
          confirm: preview.confirm,
        }),
      );
    } catch (e) {
      setError(String(e));
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }
  const name = (j: Job) => (
    <>
      {j.name} · {j.project} {j.crown && gt`Boss`} {j.important && gt`★ Important`}
    </>
  );
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {lost && !preview && (
        <>
          <p>
            {gt`Select the background jobs to restart.`} {lost.blocked}
          </p>
          {lost.jobs.map((j) => (
            <label key={j.id}>
              <input
                type="checkbox"
                disabled={busy}
                checked={checked.includes(j.id)}
                onChange={() => setChecked(toggle(checked, j.id))}
              />
              {name(j)}
            </label>
          ))}
          {Object.entries(lost.excluded).map(([why, n]) => (
            <small key={why}>
              {why} · {n}{" "}
            </small>
          ))}
          {!!lost.jobs.length && (
            <button
              data-primary=""
              onClick={review}
              disabled={busy || !!lost.blocked || !checked.length}
            >
              {gt`Review`} ({checked.length})
            </button>
          )}
        </>
      )}
      {preview && !out && (
        <>
          <p>
            {gt`Check the commands. Jobs restart one at a time in their own folders.`}{" "}
            {preview.blocked}
          </p>
          {preview.jobs.map((j) => (
            <section key={j.id}>
              {name(j)}
              <pre>{j.command}</pre>
              {gt`If that fails`}
              <pre>
                {j.fallback.unavailable ?? j.fallback.command} {j.fallback.envKeys?.join(", ")}
              </pre>
            </section>
          ))}
          {preview.message && (
            <>
              <h3>
                {gt`Then send this message to`}{" "}
                {preview.message.to
                  .map((id) => preview.jobs.find((j) => j.id === id)?.name ?? id)
                  .join(", ")}
              </h3>
              <pre>{preview.message.text}</pre>
              <p>{preview.sendBlocked}</p>
            </>
          )}
          <button disabled={busy} onClick={() => setPreview(undefined)}>{gt`Back`}</button>
          <button data-primary="" disabled={busy || !!preview.blocked} onClick={run}>
            {busy ? gt`Restarting…` : gt`Restart`} ({preview.jobs.length})
          </button>
        </>
      )}
      {out && (
        <div role="status">
          {out.results.map((r) => (
            <p key={r.id}>
              {lost?.jobs.find((j) => j.id === r.id)?.name} <Outcome result={r} />{" "}
              {out.messages
                .filter((m) => m.id === r.id)
                .map((m) => (
                  <Outcome key={m.id} result={m} />
                ))}
            </p>
          ))}
        </div>
      )}
      {(!preview || out) && lost && (
        <>
          {!!lost.sessions.length && <h3>{gt`Resume these sessions manually in a terminal`}</h3>}
          {lost.sessions.map((s) => (
            <div key={s.id}>
              {name(s)}
              <pre>{s.command}</pre>
              <Copy text={s.command} />
            </div>
          ))}
          {lost.codex.map((c) => (
            <p key={c.id}>
              {name(c)} · {c.note}
            </p>
          ))}
        </>
      )}
    </>
  );
}
