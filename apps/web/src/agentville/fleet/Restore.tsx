import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";
import { EngineRequestError } from "@t3tools/agentville-client";
import { Deliberate } from "../deliberate";
import { failureReason } from "../menu/events";
import { api, type Recipient, type Result } from "./api";
import { Copy, Outcome, toggle } from "./shared";

type Job = Recipient & { project: string; important: boolean; crown: boolean; seen?: number };
type Lost = {
  crashBoot?: number | null;
  boot?: number;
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

/**
 * A run that has no answer yet. It lives outside the dialog so that reopening it can't start the
 * same restore twice. The engine answers only when every job is done, so without an answer the
 * jobs that leave the lost list are the only progress there is.
 */
let pending: { jobs: (Recipient & Job)[]; until: number; crown: boolean } | undefined;
/** The engine gives one job two start attempts and two waits: about six minutes. */
const PER_JOB_MS = 7 * 60_000;
const POLL_MS = 3000;
/** The engine said no, so nothing started. Anything else may have. */
const refused = (e: unknown) =>
  e instanceof EngineRequestError && (e.status < 500 || e.status === 501);

function Unconfirmed({ onStop }: { onStop: () => void }) {
  const gt = useGT();
  const [run] = useState(() => pending!);
  const [lost, setLost] = useState(() => run.jobs.map((j) => j.id));
  const [late, setLate] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Poll the engine only while this view is open.
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await api<Lost>("restore");
        if (!active) return;
        const ids = data.jobs.map((j) => j.id);
        const left = run.jobs.map((j) => j.id).filter((id) => ids.includes(id));
        setLost(left);
        if (!left.length) {
          pending = undefined;
          return;
        }
      } catch {
        /* Keep asking: the engine may be busy or away. */
      }
      if (!active) return;
      setLate(Date.now() > run.until);
      timer = setTimeout(poll, POLL_MS);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [run]);
  return (
    <div role="status">
      <p>
        {!lost.length
          ? gt`Every chosen job is running again.`
          : late
            ? gt`The engine never confirmed this restore. Check these agents before you try again.`
            : gt`Still restoring. No answer from the engine yet, so don't start it again.`}
      </p>
      {run.crown && <p>{gt`Check that the restarted boss received its message.`}</p>}
      {run.jobs.map((j) => (
        <p key={j.id}>
          {j.name} · {lost.includes(j.id) ? gt`Waiting` : gt`Running`}
        </p>
      ))}
      {late && !!lost.length && (
        <button
          onClick={() => {
            pending = undefined;
            onStop();
          }}
        >{gt`Back to the list`}</button>
      )}
    </div>
  );
}

export function Restore() {
  const [waiting, setWaiting] = useState(() => !!pending);
  return waiting ? <Unconfirmed onStop={() => setWaiting(false)} /> : <Review />;
}

function Review() {
  const gt = useGT();
  const m = useMessages();
  const [now] = useState(Date.now);
  const [lost, setLost] = useState<Lost>();
  const [checked, setChecked] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState("");
  const [out, setOut] = useState<{ results: Result[]; messages: Result[] }>();
  // Not in the effect's list: another language must not fetch again and undo what was chosen.
  const unread = useEffectEvent((e: unknown) => setError(failureReason(e, m)));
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
        if (active) unread(e);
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
      setError(failureReason(e, m));
    }
    setBusy(false);
  }
  async function run() {
    if (!preview?.confirm || preview.blocked || !preview.jobs.length || busy || out) return;
    setBusy(true);
    setError("");
    // Set before the request: closing the dialog mid-run must not offer the same jobs again.
    const attempt = {
      jobs: preview.jobs,
      until: Date.now() + preview.jobs.length * PER_JOB_MS,
      crown: !!preview.message,
    };
    pending = attempt;
    try {
      const done = await api<{ results: Result[]; messages: Result[] }>("restore/run", {
        confirm: preview.confirm,
      });
      pending = undefined;
      setOut(done);
    } catch (e) {
      if (refused(e)) {
        pending = undefined;
        setError(failureReason(e, m));
        setPreview(undefined);
      } else setUnconfirmed(true);
    }
    setBusy(false);
  }
  function ago(time: number) {
    const minutes = Math.floor(Math.max(0, now - time) / 60_000);
    if (minutes < 1) return gt`moments ago`;
    if (minutes < 60) return gt`${{ minutes }} min ago`;
    if (minutes < 2880) return gt`${{ hours: Math.floor(minutes / 60) }} hr ago`;
    return gt`${{ days: Math.floor(minutes / 1440) }} days ago`;
  }
  const seen = (time?: number) => {
    if (!time) return "";
    const clock = new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return gt`last seen ${{ clock }} · ${{ ago: ago(time) }}`;
  };
  const excluded: Record<string, string> = {
    running: gt`still running`,
    stopped: gt`stopped on purpose`,
    removed: gt`removed`,
    "no-transcript": gt`without a saved conversation`,
    "not-chosen": gt`a terminal session not marked Important`,
  };
  const name = (j: Job) => (
    <>
      {j.name} · {j.project} {j.crown && gt`Boss`} {j.important && gt`★ Important`}{" "}
      <small>{seen(j.seen)}</small>
    </>
  );
  function lede(data: Lost) {
    if (!data.crashBoot) return gt`No restart since the agents were last seen running.`;
    const when = ago(data.boot ?? data.crashBoot);
    return data.jobs.length || data.sessions.length || data.codex.length
      ? gt`Your Mac restarted ${{ when }}. These were running before it: every background agent, plus terminal sessions you marked Important.`
      : gt`Your Mac restarted ${{ when }}. No background agent needs restoring.`;
  }
  if (unconfirmed)
    return (
      <Unconfirmed
        onStop={() => {
          setPreview(undefined);
          setUnconfirmed(false);
        }}
      />
    );
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {lost && !preview && (
        <>
          <p>
            {lede(lost)} {lost.blocked}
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
          {Object.values(lost.excluded).some(Boolean) && (
            <small>
              {gt`Not listed:`}{" "}
              {Object.entries(lost.excluded)
                .filter(([, n]) => n)
                .map(([why, n]) => `${n} ${excluded[why] ?? why}`)
                .join(", ")}
              .
            </small>
          )}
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
          <Deliberate act="restart">
            <button data-primary="" disabled={busy || !!preview.blocked} onClick={run}>
              {busy ? gt`Restarting…` : gt`Restart`} ({preview.jobs.length})
            </button>
          </Deliberate>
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
