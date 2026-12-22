import { T, useGT } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogPopup,
  DialogTitle,
  DialogPanel,
} from "../../components/ui/dialog";
import { villageStore } from "../village/store";
import { HandoffList } from "../handoffs/HandoffList";
import { Handoffs } from "../handoffs/model";
import { Accounts, AddResult, Providers, pinDefault } from "./model";
import { request } from "./api";

export default function ProvidersDialog() {
  return (
    <Dialog>
      <DialogTrigger className="cursor-pointer hover:underline">
        <T>Providers</T>
      </DialogTrigger>
      <DialogPopup>
        <DialogTitle className="px-5 pt-5">
          <T>Providers and handoffs</T>
        </DialogTitle>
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
  const [history, setHistory] = useState<typeof Handoffs.Type>();
  const [refresh, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const adding = accounts?.byProvider.gemini?.adding;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    function failed(e: unknown) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
    }
    void request("providers", Providers, signal).then(setProviders, failed);
    void request("accounts", Accounts, signal).then(setAccounts, failed);
    void request("handoffs", Handoffs, signal).then(setHistory, failed);
    return () => controller.abort();
  }, [refresh]);
  async function run(path: string, body: object) {
    setBusy(true);
    setError("");
    try {
      const result = await request(path, AddResult, undefined, body);

      if (result.error) setError(result.error);
      reload((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const save = (patch: object) => run("providers/settings", patch);
  const gemini = { provider: "gemini" };
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setError("");
          reload((n) => n + 1);
        }}
      >
        <T>Refresh</T>
      </Button>
      {providers?.providers.map((p) => {
        const group =
          p.id === "claude" || p.id === "gemini" ? accounts?.byProvider[p.id] : undefined;
        return (
          <section key={p.id} className="space-y-1 border-t pt-3">
            <h3 className="font-medium">
              {p.id === "gemini" ? (
                <span className="text-violet-500">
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
                <T>Quota exhausted</T>{" "}
                {p.exhausted.until ? new Date(p.exhausted.until).toLocaleString() : null}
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
                      <span className="text-violet-500">✦</span> {a.name || a.title || a.id}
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
          key={JSON.stringify([providers.handoff.minWaitMs, providers.agentStarts])}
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
              <option value="claude">Claude</option>
              <option value="gemini">Gemini</option>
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
      {history && <HandoffList records={history.handoffs} run={run} />}
    </fieldset>
  );
}
