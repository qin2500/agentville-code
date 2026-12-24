import { T, useGT, Var } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
} from "../../components/ui/dialog";
import { time } from "../usage/display";
import { villageStore } from "../village/store";
import { HandoffList } from "../handoffs/HandoffList";
import { loadHandoffs, useHandoffs, useWaitingCount, useWaitingText } from "../handoffs/waiting";
import { Accounts, AddResult, Providers, pinDefault } from "./model";
import { request } from "./api";

export default function ProvidersDialog({ variant = "ghost" }: { variant?: "ghost" | "outline" }) {
  const gt = useGT();
  const waiting = useWaitingCount();
  const waitingText = useWaitingText();
  return (
    <Dialog>
      <DialogTrigger
        aria-label={waiting ? `${gt`Providers`} · ${waitingText}` : undefined}
        data-agentville-open="providers"
        render={<Button size="xs" variant={variant} />}
      >
        <T>Providers</T>
        {waiting > 0 && <b className="text-warning-foreground">{waiting}</b>}
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Providers and handoffs</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Panel />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function Panel() {
  const gt = useGT();
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  const [providers, setProviders] = useState<typeof Providers.Type>();
  const [accounts, setAccounts] = useState<typeof Accounts.Type>();
  const { records } = useHandoffs();
  // What waits for an answer is what the dialog was opened for. It stays there while it is answered.
  const [asked] = useState(useWaitingCount() > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const adding = accounts?.byProvider.gemini?.adding;
  function load(signal?: AbortSignal) {
    function failed(e: unknown) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : String(e));
    }
    void request("providers", Providers, signal).then(setProviders, failed);
    void request("accounts", Accounts, signal).then(setAccounts, failed);
    void loadHandoffs(signal).catch(failed);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the engine while the dialog is open and aborts on close.
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);
  async function run(path: string, body: object) {
    setBusy(true);
    setError("");
    try {
      const result = await request(path, AddResult, undefined, body);
      if (result.error) setError(result.error);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }
  const save = (patch: object) => run("providers/settings", patch);
  const gemini = { provider: "gemini" };
  const handoffs = records && <HandoffList records={records} run={run} />;
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
      {error && (
        <p role="alert" className="break-words text-destructive-foreground">
          {error}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setError("");
          load();
        }}
      >
        <T>Refresh</T>
      </Button>
      {asked && handoffs}
      {providers?.providers.map((p) => {
        const group =
          p.id === "claude" || p.id === "gemini" ? accounts?.byProvider[p.id] : undefined;
        return (
          <section key={p.id} className="space-y-1 border-t pt-3">
            <h3 className="font-medium">
              {p.id === "gemini" ? (
                <span className="text-gemini">
                  <T>✦ Gemini · Antigravity (agy)</T>
                </span>
              ) : (
                p.label
              )}
              {p.id === "codex" && (
                <>
                  {" "}
                  · <T>Display only</T>
                </>
              )}
            </h3>
            {!p.available && (
              <p>
                <T>Unavailable</T> {p.why}
              </p>
            )}
            {p.exhausted && (
              <p>
                {p.exhausted.until ? (
                  <T>
                    Quota exhausted until <Var>{time(p.exhausted.until)}</Var>
                  </T>
                ) : (
                  <T>Quota exhausted</T>
                )}
              </p>
            )}
            {group?.error}
            {group?.accounts.map((a) => (
              <p key={a.id}>
                {a.label || a.id} {a.active && a.signedIn !== false && <T>· Active</T>}
              </p>
            ))}
            {p.id === "gemini" && group && (
              <>
                <p className="text-muted-foreground">
                  <T>One Google account. If no reset time is reported, assume five hours.</T>
                </p>
                {snapshot?.agents
                  .filter((a) => a.provider === "gemini")
                  .map((a) => (
                    <p key={a.id}>
                      <span className="text-gemini">✦</span> {a.name || a.title || a.id}
                    </p>
                  ))}
                {adding ? (
                  <>
                    <p>
                      <T>
                        Sign in through agy, paste the browser code into the terminal, then finish
                        here.
                      </T>
                    </p>
                    <Button size="sm" onClick={() => run("accounts/add/finish", gemini)}>
                      <T>Finish sign-in</T>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => run("accounts/add/cancel", gemini)}
                    >
                      <T>Cancel</T>
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => run("accounts/add/start", gemini)}
                  >
                    {group?.accounts.length ? <T>Sign in again</T> : <T>Add Gemini account</T>}
                  </Button>
                )}
              </>
            )}
          </section>
        );
      })}
      {providers && (
        <form
          className="space-y-3 border-t pt-3 [&_label]:flex [&_label]:justify-between [&_input]:w-16 [&_select]:bg-background"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const minutes = Number(data.get("minutes")),
              perHour = Number(data.get("perHour")),
              maxDepth = Number(data.get("maxDepth"));
            void save({
              handoff: { minWaitMs: minutes * 60000 },
              agentStarts: { perHour, maxDepth },
            });
          }}
        >
          <label>
            <T>Default provider</T>
            <select
              value={providers.defaultProvider}
              onChange={(e) => save(pinDefault(providers.providerOrder, e.target.value))}
            >
              {providers.providers
                .filter((p) => p.id !== "codex")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
            </select>
          </label>
          <p>
            <T>Try accounts within the same provider first.</T>
          </p>
          <p>
            <T>Provider order</T> · {providers.providerOrder.join(" → ")}
          </p>
          <label>
            <T>Handoff when out</T>
            <select
              value={providers.handoff.mode}
              onChange={(e) => save({ handoff: { mode: e.target.value } })}
            >
              <option value="off">{gt`Off · Pause and wait`}</option>
              <option value="ask">{gt`Ask first`}</option>
              <option value="auto">{gt`Automatic`}</option>
            </select>
          </label>
          {providers.handoff.mode === "off" && (
            <p>
              <T>Automatic Gemini handoff is off. Wait for quota to reset.</T>
            </p>
          )}
          <label>
            <T>Wait for a reset under (minutes)</T>
            <input
              // Each number follows its own saved value: another setting never takes back what is typed.
              key={providers.handoff.minWaitMs}
              type="number"
              name="minutes"
              required
              min={0}
              max={1440}
              defaultValue={Math.round(providers.handoff.minWaitMs / 60000)}
            />
          </label>
          <label>
            <T>Allow agents to start agents</T>
            <input
              type="checkbox"
              checked={providers.agentStarts.enabled}
              onChange={(e) => save({ agentStarts: { enabled: e.target.checked } })}
            />
          </label>
          <label>
            <T>Starts per hour</T>
            <input
              key={providers.agentStarts.perHour}
              type="number"
              required
              name="perHour"
              min={1}
              max={60}
              defaultValue={providers.agentStarts.perHour}
            />
          </label>
          <label>
            <T>Maximum depth</T>
            <input
              key={providers.agentStarts.maxDepth}
              type="number"
              required
              name="maxDepth"
              min={1}
              max={3}
              defaultValue={providers.agentStarts.maxDepth}
            />
          </label>
          <Button type="submit" size="sm">
            <T>Save limits</T>
          </Button>
        </form>
      )}
      {!asked && handoffs}
    </fieldset>
  );
}
