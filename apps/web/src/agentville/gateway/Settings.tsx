import * as S from "effect/Schema";
import { useEffect, useState } from "react";
import { T, useGT, useMessages } from "gt-react";
import { villageClient as client } from "../village/store";
import { Picker } from "./Picker";
import { Card, useMail } from "./Card";
import { errorText } from "./mail";

// TERM ships independently. Resolve its stage before asking the engine to start a PTY.
const terminalStage = import.meta.glob<{ openAgentTerminal: (id: string, name: string) => void }>(
  "../terminal/store.ts",
);
const Status = S.Struct({
  live: S.Boolean,
  unread: S.Number,
  autoMinutes: S.Number,
  autoSendSeconds: S.Number,
});
const Routes = S.Struct({
  routes: S.Array(
    S.Struct({ id: S.String, agentId: S.String, agentName: S.String, about: S.String }),
  ),
});
const History = S.Struct({
  items: S.Array(
    S.Struct({
      id: S.String,
      status: S.String,
      kind: S.String,
      to: S.optionalKey(S.NullOr(S.String)),
      key: S.optionalKey(S.NullOr(S.String)),
    }),
  ),
});
async function load(signal: AbortSignal) {
  const [status, { routes }, { items }] = await Promise.all([
    client.get("gateway/status", Status, { signal }),
    client.get("gateway/routes", Routes, { signal }),
    client.get("gateway/outbox", History, { signal }),
  ]);
  return { ...status, routes, recent: items.filter((i) => i.status !== "pending").slice(0, 3) };
}
type State = Awaited<ReturnType<typeof load>>;
type SavePath = "terminal" | "routes" | "route/settings";
async function apply(path: SavePath, body: unknown, unavailable: string) {
  if (path === "routes") return client.post("gateway/routes", body, Routes);
  if (path === "route/settings")
    return client.post(
      "gateway/route/settings",
      body,
      S.Struct({ autoMinutes: S.Number, autoSendSeconds: S.Number }),
    );
  const loadStage = terminalStage["../terminal/store.ts"];
  if (!loadStage) throw new Error(unavailable);
  const stage = await loadStage();
  const terminal = await client.post(
    "gateway/terminal",
    {},
    S.Struct({ id: S.String, name: S.String }),
  );
  stage.openAgentTerminal(terminal.id, terminal.name);
  return {};
}
export function GatewaySettings({
  heading = true,
  deadlinesLocked,
}: {
  /** Off where the page already names the section. */
  heading?: boolean;
  /** Why this session can't change the two deadlines, when it can't. */
  deadlinesLocked?: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const mail = useMail();
  const [state, setState] = useState<State>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [chosen, choose] = useState("");
  const [about, describe] = useState("");
  const [done, setDone] = useState<string[]>([]);
  const name = mail?.name;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the engine's gateway state once while the panel is mounted
  useEffect(() => {
    if (!name) return;
    const controller = new AbortController();
    void load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState(data);
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setError(String(cause));
      },
    );
    return () => controller.abort();
  }, [name]);
  if (!mail) return null;
  if (!state)
    return error ? (
      <p role="alert">{error}</p>
    ) : (
      <p>
        <T>Loading gateway…</T>
      </p>
    );
  const agent = mail.agents.find((a) => a.id === chosen);
  const unavailable = gt`The terminal panel is unavailable.`;
  const failed = gt`Gateway update failed`;
  const waiting = mail.outbox.filter((item) => !done.includes(item.id)).length;
  function report(cause: unknown) {
    setError(errorText(cause, failed, m));
  }
  function refresh() {
    void load(new AbortController().signal).then(setState, report);
  }
  function save(path: SavePath, body: unknown) {
    setBusy(true);
    setError("");
    void apply(path, body, unavailable).then(
      (patch) => {
        setState((old) => old && { ...old, ...patch });
        if (path === "routes") {
          describe("");
          choose("");
        }
        setBusy(false);
        refresh();
      },
      (cause: unknown) => {
        report(cause);
        setBusy(false);
      },
    );
  }
  return (
    <section className="grid gap-3 p-3 text-sm">
      {heading && (
        <h4 className="font-semibold">
          <T>Gateway</T>
        </h4>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <p>
        {state.live
          ? gt`${{ name: String(name) }} · running · ${{ count: state.unread }} unread · receives only`
          : gt`${{ name: String(name) }} · not running · ${{ count: state.unread }} unread · receives only`}
      </p>
      {!state.live && (
        <button type="button" disabled={busy} onClick={() => void save("terminal", {})}>
          <T>Open terminal</T>
        </button>
      )}
      {waiting > 0 && (
        <p>{gt`${{ count: waiting }} waiting for your approval. Unless you hold them, they send by themselves after the time set below.`}</p>
      )}
      {mail.outbox
        .filter((item) => !done.includes(item.id))
        .map((item) => (
          <Card
            key={item.id}
            item={item}
            agents={mail.agents}
            active
            onDone={() => {
              setDone((ids) => [...ids, item.id]);
              refresh();
            }}
          />
        ))}
      <ul>
        {state.recent.map((i) => (
          <li key={i.id}>
            {i.id} ·{" "}
            {i.kind === "ask"
              ? gt`to ${{ recipient: String(i.to) }}`
              : gt`reply ${{ message: String(i.key) }}`}{" "}
            · {i.status}
          </li>
        ))}
      </ul>
      <fieldset
        disabled={busy}
        className="grid min-w-0 gap-3 [&_input]:rounded [&_input]:border [&_input]:p-1 [&_button]:underline"
      >
        <legend className="font-semibold">
          <T>Routing</T>
        </legend>
        <p>
          <T>
            A judge (a small AI with no tools) reads each new message as it arrives and makes one
            call: send it to one of your recent agents, keep it in the mailbox because no agent
            fits, or reject it as a troll or scam. Routes below are hints: an agent with a route is
            preferred for what it handles. You get a pop-up with the call and its reason, where you
            can send it to any agent, add a note, keep it or reject it.
          </T>
        </p>
        {state.routes.length === 0 && (
          <p>
            <T>No routes yet: messages still pop up, and you choose the agent.</T>
          </p>
        )}
        {state.routes.map((r) => (
          <p key={r.id}>
            {r.agentName}: {r.about}{" "}
            <button
              type="button"
              onClick={() =>
                void save("routes", { routes: state.routes.filter((row) => row.id !== r.id) })
              }
            >
              <T>Remove</T>
            </button>
          </p>
        ))}
        <Picker agents={mail.agents} value={agent?.id ?? ""} onChange={choose} />
        <input
          aria-label={gt`What the agent handles`}
          maxLength={300}
          value={about}
          onChange={(e) => describe(e.target.value)}
          placeholder={gt`What it handles, e.g. billing and invoices`}
        />
        <button
          type="button"
          onClick={() => {
            if (!agent || !about.trim()) {
              setError(gt`Choose an agent and say what it handles.`);
              return;
            }
            save("routes", {
              routes: [
                ...state.routes,
                { agentId: agent.id, agentName: agent.name, about: about.trim() },
              ],
            });
          }}
        >
          <T>Add</T>
        </button>
        {deadlinesLocked && <p role="note">{deadlinesLocked}</p>}
        {(["autoMinutes", "autoSendSeconds"] as const).map((field) => (
          <form
            key={field}
            onSubmit={(e) => {
              e.preventDefault();
              void save("route/settings", {
                [field]: Number(new FormData(e.currentTarget).get(field)),
              });
            }}
          >
            <label>
              {field === "autoMinutes" ? (
                <T>If you don't answer within</T>
              ) : (
                <T>Messages your agents send go out by themselves if you don't answer within</T>
              )}{" "}
              <input
                key={state[field]}
                name={field}
                className="w-18"
                disabled={!!deadlinesLocked}
                type="number"
                min={0}
                max={field === "autoMinutes" ? 1440 : 3600}
                required
                defaultValue={state[field]}
              />{" "}
              {field === "autoMinutes" ? (
                <T>minutes, the judge's call is carried out (0 = never).</T>
              ) : (
                <T>seconds (0 = always wait for you).</T>
              )}
            </label>{" "}
            <button type="submit" disabled={!!deadlinesLocked}>
              <T>Save</T>
            </button>
          </form>
        ))}
        <p>
          <T>
            Hold on the pop-up stops one; anything that looks like a password or key always waits.
          </T>
        </p>
      </fieldset>
    </section>
  );
}
