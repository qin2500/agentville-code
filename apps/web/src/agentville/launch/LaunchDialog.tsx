import { useAtomValue } from "@effect/atom-react";
import {
  ActionSuccess,
  EngineRequestError,
  FolderChoice,
  LaunchOptions,
  type ActionPreview,
  type Agent,
} from "@t3tools/agentville-client";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { useProjects } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerProvidersAtom } from "~/state/server";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { selectAgent } from "../address";
import { Deliberate } from "../deliberate";
import { useKept } from "../kept";
import { failureReason } from "../menu/events";
import { openPlainPaneFromList } from "../panes/open";
import { villageClient, villageStore } from "../village/store";
import { previewAction, runAction, useLaunch, type LaunchRequest } from "./actions";
import { firstTurn } from "./thread";

function close() {
  useLaunch.setState({ request: null });
}

export default function LaunchDialog() {
  const request = useLaunch((s) => s.request);
  return (
    <>
      <Button size="compact" onClick={() => useLaunch.setState({ request: { kind: "start" } })}>
        <T>New agent</T>
      </Button>
      {request?.kind === "bypass" ? (
        <BypassDialog
          key={request.agent.id}
          agent={request.agent}
          isOpen={() => useLaunch.getState().request === request}
        />
      ) : (
        request && <LaunchForm key={formOf(request)} request={request} />
      )}
    </>
  );
}

/** Asks before restarting a job with its permissions bypassed, and stays to say it is waiting. */
function BypassDialog({ agent, isOpen }: { agent: Agent; isOpen: () => boolean }) {
  const gt = useGT();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { id, name } = agent;

  async function restart() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await villageClient.post(`agents/${encodeURIComponent(id)}/bypass`, {}, ActionSuccess);
      toastManager.add({ type: "success", title: gt`${{ name }} now bypasses permissions` });
      if (isOpen()) close();
    } catch (e) {
      const reason = failureReason(e, m);
      if (isOpen()) setError(reason);
      else {
        toastManager.add({
          type: "error",
          title: gt`Couldn't switch ${{ name }} to bypass permissions`,
          description: reason,
        });
      }
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Switch ${{ name }} to bypass permissions?`}</DialogTitle>
          <DialogDescription>
            {gt`Restarts ${{ name }} with permissions bypassed. It picks its conversation back up, but anything it's doing right now is interrupted.`}
          </DialogDescription>
        </DialogHeader>
        {(busy || error) && (
          <DialogPanel>
            {busy ? (
              <p role="status" className="text-sm">
                <T>In the middle of a turn, it gets up to 2 minutes to finish that first.</T>
              </p>
            ) : (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {busy ? <T>Close</T> : <T>Cancel</T>}
          </Button>
          <Deliberate act="bypass">
            <Button
              variant="destructive"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void restart()}
            >
              {busy ? <T>Switching…</T> : <T>Switch</T>}
            </Button>
          </Deliberate>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

type Request = Exclude<LaunchRequest, { kind: "bypass" }>;

const previewStop = (agent: Agent) => previewAction(villageClient, { kind: "stop", id: agent.id });

/** A name typed for one agent's fork has nothing to do with another's, or with a new agent. */
const formOf = (request: Request) =>
  `launch:${request.kind}:${request.kind === "start" ? "" : request.agent.id}:`;

function LaunchForm({ request }: { request: Request }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const providers = useAtomValue(primaryServerProvidersAtom).filter(
    (p) => p.enabled && p.models.length,
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const rename = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [options, setOptions] = useState<LaunchOptions>();
  const [provider, setProvider] = useState("");
  const kept = formOf(request);
  const cwd = request.kind === "start" ? (request.cwd ?? "") : "";
  const [folder, setFolder] = useKept(kept + "folder:" + cwd, "");
  const [prompt, setPrompt] = useKept(kept + "prompt", "");
  const [name, setName] = useKept(kept + "name", "");
  const [project, setProject] = useState("");
  const [thread, setThread] = useState(false);
  const [preview, setPreview] = useState<ActionPreview>();
  const [done, setDone] = useState<ActionSuccess>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(request.kind === "stop");
  const [picking, setPicking] = useState(false);
  const submitButton = useRef<HTMLButtonElement>(null);
  const choices = options?.providers[provider];
  const title =
    request.kind === "start"
      ? gt`New agent`
      : request.kind === "fork"
        ? gt`Fork agent`
        : gt`Stop job`;

  // Not in the effect's list: another language must not fetch again and undo what was chosen.
  const unread = useEffectEvent((e: unknown) => setError(failureReason(e, m)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load server choices only while the launch dialog is open.
  useEffect(() => {
    if (request.kind !== "start") return;
    const controller = new AbortController();
    void villageClient
      .get("act/options", LaunchOptions, { signal: controller.signal })
      .then((o) => {
        if (controller.signal.aborted) return;
        setOptions(o);
        const guess = o.projects.find(
          (p) => request.cwd === p.dir || request.cwd?.startsWith(p.dir + "/"),
        );
        setProject(guess?.dir ?? o.projects[0]?.dir ?? "");
        setProvider(
          o.providers[o.defaultProvider]?.available
            ? o.defaultProvider
            : (Object.keys(o.providers).find((k) => o.providers[k]?.available) ??
                o.defaultProvider),
        );
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) unread(e);
      });
    return () => controller.abort();
  }, [request]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop has nothing to fill in: its command shows at once.
  useEffect(() => {
    if (request.kind !== "stop") return;
    let current = true;
    void previewStop(request.agent)
      .then(
        (next) => current && setPreview(next),
        (e: unknown) => current && unread(e),
      )
      .finally(() => current && setBusy(false));
    return () => {
      current = false;
    };
  }, [request]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reviewing locks the form, which drops the focus: give it to the button that runs the command.
  useEffect(() => {
    if (preview && !busy) submitButton.current?.focus();
  }, [preview, busy]);

  const hasTerminal = villageStore.getState().snapshot?.term?.available;
  const plain = (kind: "shell" | "claude", label: string, hint: string) => (
    <Button
      variant="ghost"
      title={hint}
      disabled={busy}
      onClick={() => {
        close();
        void openPlainPaneFromList(kind, folder.trim() || project || undefined);
      }}
    >
      {label}
    </Button>
  );
  // A stop that is only being looked up can still be left.
  const locked = busy && (request.kind !== "stop" || !!preview);

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(failureReason(e, m));
      // A stop has no form to go back to, only its command with a new confirmation.
      setPreview(
        request.kind === "stop"
          ? await previewStop(request.agent).catch(() => undefined)
          : undefined,
      );
    }
    setBusy(false);
  }

  async function submit(data: FormData) {
    if (preview) {
      try {
        setDone(await runAction(villageClient, preview));
        setPrompt("");
        setName("");
      } catch (e) {
        throw new Error(
          e instanceof EngineRequestError && e.status === 409
            ? gt`That confirmation expired. Check the command again.`
            : failureReason(e, m),
          { cause: e },
        );
      }
      return;
    }
    const value = (key: string) => String(data.get(key) ?? "");
    if (request.kind !== "start") {
      setPreview(
        await previewAction(villageClient, { kind: request.kind, id: request.agent.id, name }),
      );
      return;
    }
    if (!prompt.trim()) throw new Error(gt`Write a prompt for the new agent.`);
    if (thread) {
      const selected = projects.find((p) => p.id === value("project"));
      const instance = providers.find((p) => p.instanceId === value("instance"));
      const model = value("threadModel");
      if (!environmentId || !selected || !instance?.models.some((m) => m.slug === model))
        throw new Error(gt`Choose a local project and model.`);
      const command = firstTurn(
        environmentId,
        selected.id,
        instance.instanceId,
        model,
        prompt,
        name,
      );
      const result = await startTurn(command);
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      // The village shows only a title someone chose, and a rename is what counts as choosing.
      const title = name.trim();
      if (title)
        await rename({ environmentId, input: { threadId: command.input.threadId, title } });
      setPrompt("");
      setName("");
      close();
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, command.input.threadId)),
      });
      return;
    }
    const cwd = folder.trim() || project;
    if (!cwd) throw new Error(gt`Choose a project or enter a full folder path.`);
    setPreview(
      await previewAction(villageClient, {
        kind: "start",
        provider,
        cwd,
        prompt,
        name,
        model: value("model"),
        effort: value("effort"),
        permissionMode: value("permissionMode"),
        worktree: data.has("worktree"),
      }),
    );
  }

  if (done) return <Outcome request={request} result={done} />;
  return (
    <Dialog
      open
      // A click beside it loses nothing that was typed.
      disablePointerDismissal={request.kind !== "stop"}
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            className="grid gap-4 text-sm"
            onKeyDown={(e) => {
              // ⌘/Ctrl+Enter reviews from any field, as in the legacy New agent sheet.
              if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || preview) return;
              e.preventDefault();
              e.currentTarget.requestSubmit();
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void perform(() => submit(data));
            }}
          >
            {request.kind !== "start" && <strong>{request.agent.name}</strong>}
            <fieldset
              hidden={!!preview}
              disabled={busy || !!preview}
              className="space-y-3 **:data-[slot=field]:grid **:data-[slot=field]:gap-1 [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:bg-background [&_select]:p-2"
            >
              {request.kind === "start" && (
                <>
                  <label data-slot="field">
                    <T>Target</T>
                    <select
                      value={thread ? "thread" : "background"}
                      onChange={(e) => setThread(e.target.value === "thread")}
                    >
                      <option value="background">{gt`Background job`}</option>
                      <option value="thread">{gt`T3 thread`}</option>
                    </select>
                  </label>
                  {thread ? (
                    <ThreadFields />
                  ) : (
                    options && (
                      <>
                        <label data-slot="field">
                          <T>Provider</T>
                          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
                            {Object.entries(options.providers).map(([id, p]) => (
                              <option key={id} value={id} disabled={!p.available}>
                                {p.label}
                                {p.why ? ` (${p.why})` : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                        {!!options.projects.length && (
                          <label data-slot="field">
                            <T>Project</T>
                            <select value={project} onChange={(e) => setProject(e.target.value)}>
                              {options.projects.map((p) => (
                                <option key={p.dir} value={p.dir}>
                                  {p.name} ({p.dir})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <label data-slot="field">
                          <T>Folder override (full path)</T>
                          <Input value={folder} onChange={(e) => setFolder(e.target.value)} />
                        </label>
                        <Button
                          variant="outline"
                          title={gt`Pick the folder in a file browser`}
                          onClick={() =>
                            void perform(async () => {
                              setPicking(true);
                              const start = folder.trim() || project;
                              const result = await villageClient
                                .post("pick-folder", { start }, FolderChoice)
                                .catch((e: unknown) => {
                                  const reason = failureReason(e, m);
                                  throw new Error(gt`Couldn't pick a folder: ${{ reason }}`, {
                                    cause: e,
                                  });
                                })
                                .finally(() => setPicking(false));
                              if ("path" in result) setFolder(result.path);
                            })
                          }
                        >
                          {picking ? gt`Choosing…` : gt`Browse…`}
                        </Button>
                        {choices && (
                          <div key={provider} className="grid grid-cols-3 gap-2">
                            {(
                              [
                                ["model", gt`Model`, choices.models],
                                ["effort", gt`Effort`, choices.efforts],
                                [
                                  "permissionMode",
                                  gt`Permissions`,
                                  choices.modes.filter((m) => m !== "bypassPermissions"),
                                ],
                              ] as const
                            ).map(([key, label, list]) => (
                              <label key={key} data-slot="field">
                                {label}
                                <select name={key}>
                                  {list.map((v) => (
                                    <option key={v} value={v}>
                                      {v || gt`Default`}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ))}
                          </div>
                        )}
                        <label>
                          <input type="checkbox" name="worktree" />{" "}
                          <T>Work in a new git worktree</T>
                        </label>
                      </>
                    )
                  )}
                  <label data-slot="field">
                    <T>Prompt</T>
                    <Textarea
                      required
                      name="prompt"
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      rows={5}
                      maxLength={thread ? undefined : choices?.promptMax}
                    />
                  </label>
                </>
              )}
              {request.kind !== "stop" && (
                <label data-slot="field">
                  <T>Name (optional)</T>
                  <Input
                    name="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={thread ? 80 : (choices?.nameMax ?? 80)}
                  />
                </label>
              )}
            </fieldset>
            {preview && (
              <>
                <p className="break-all">{preview.cwd}</p>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3">
                  {preview.command}
                </pre>
                {request.kind === "stop" && (
                  <p>
                    <T>The job stops, but its conversation is kept.</T>
                  </p>
                )}
                {preview.blocked && <p role="alert">{preview.blocked}</p>}
              </>
            )}
            {request.kind === "stop" && busy && !preview && (
              <p role="status">
                <T>Checking…</T>
              </p>
            )}
            {error && (
              <p role="alert" className="text-destructive-foreground">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {request.kind === "start" && !thread && !preview && hasTerminal && (
                <>
                  {plain("shell", gt`Terminal here`, gt`Open a plain terminal in this project`)}
                  {plain(
                    "claude",
                    gt`Claude here`,
                    gt`Start an interactive Claude Code session in this project, no prompt`,
                  )}
                </>
              )}
              <Button variant="ghost" disabled={locked} onClick={close}>
                {error && request.kind === "stop" ? <T>Close</T> : <T>Cancel</T>}
              </Button>
              {preview && request.kind !== "stop" && (
                <Button variant="outline" disabled={busy} onClick={() => setPreview(undefined)}>
                  <T>Back</T>
                </Button>
              )}
              {(preview || request.kind !== "stop") && (
                <Deliberate act={thread ? "thread" : preview?.confirm}>
                  <Button
                    ref={submitButton}
                    type="submit"
                    disabled={
                      busy ||
                      !!preview?.blocked ||
                      (request.kind === "start" && !thread && !choices?.available)
                    }
                  >
                    {thread
                      ? gt`Start thread`
                      : !preview
                        ? gt`Review…`
                        : request.kind === "start"
                          ? gt`Start agent`
                          : title}
                  </Button>
                </Deliberate>
              )}
            </div>
          </form>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** What the command did: without it, a stop or a start would end in a dialog that only closes. */
function Outcome({
  request,
  result: { jobId, name },
}: {
  request: Request;
  result: ActionSuccess;
}) {
  const gt = useGT();
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  const started =
    request.kind !== "stop" && jobId && snapshot?.agents.find((agent) => agent.jobId === jobId);
  const news = (listed: boolean) => (
    <>
      {jobId && (
        <T>
          New background job{" "}
          <code>
            <Var>{jobId}</Var>
          </code>
          .{" "}
        </T>
      )}
      {listed ? <T>It's in the list now.</T> : <T>It appears in the list within a few seconds.</T>}
    </>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {request.kind === "stop"
              ? gt`Stopped ${{ name: request.agent.name }}`
              : request.kind === "fork"
                ? gt`Forked ${{ name: request.agent.name }}`
                : name
                  ? gt`Started ${{ name }}`
                  : gt`Started the agent`}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm">
            {request.kind === "stop" ? (
              <p role="status">
                {jobId ? (
                  <T>
                    Its conversation is kept:{" "}
                    <code>
                      claude attach <Var>{jobId}</Var>
                    </code>{" "}
                    opens it again.
                  </T>
                ) : (
                  <T>Its conversation is kept.</T>
                )}
              </p>
            ) : (
              // Room for either text: a line less would move Done while somebody clicks it.
              <div className="grid *:[grid-area:1/1]">
                <p role="status">{news(!!started)}</p>
                <p aria-hidden="true" className="invisible">
                  {news(!started)}
                </p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              {/* Before Done, which keeps its place at the end when this comes up. */}
              {started && (
                <Button
                  onClick={() => {
                    close();
                    // As a link to it: the village flies there, and the list brings it into view.
                    selectAgent(started.id);
                    window.dispatchEvent(new HashChangeEvent("hashchange"));
                  }}
                >
                  <T>Show it</T>
                </Button>
              )}
              {/* It comes up where "Start agent" was: a second click would close this unread. */}
              <Deliberate act="done">
                <Button autoFocus variant={started ? "ghost" : "default"} onClick={close}>
                  <T>Done</T>
                </Button>
              </Deliberate>
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function ThreadFields() {
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const providers = useAtomValue(primaryServerProvidersAtom).filter(
    (p) => p.enabled && p.models.length,
  );
  const [id, setId] = useState("");
  const instance = providers.find((p) => p.instanceId === id) ?? providers[0];
  return (
    <>
      <label data-slot="field">
        <T>Project</T>
        <select required name="project">
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <label data-slot="field">
        <T>Provider</T>
        <select
          required
          name="instance"
          value={instance?.instanceId ?? ""}
          onChange={(e) => setId(e.target.value)}
        >
          {providers.map((p) => (
            <option key={p.instanceId} value={p.instanceId}>
              {p.displayName ?? p.instanceId}
            </option>
          ))}
        </select>
      </label>
      <label data-slot="field">
        <T>Model</T>
        <select required name="threadModel" key={instance?.instanceId}>
          {instance?.models.map((m) => (
            <option key={m.slug} value={m.slug}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
