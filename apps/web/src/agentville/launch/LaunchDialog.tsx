import { useAtomValue } from "@effect/atom-react";
import { FolderChoice, LaunchOptions, type ActionPreview } from "@t3tools/agentville-client";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { useProjects } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerProvidersAtom } from "~/state/server";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Deliberate } from "../deliberate";
import { failureReason } from "../menu/events";
import { villageClient } from "../village/store";
import { previewAction, runAction, useLaunch } from "./actions";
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
      {request && <LaunchForm request={request} />}
    </>
  );
}

type Request = NonNullable<ReturnType<typeof useLaunch.getState>["request"]>;

function LaunchForm({ request }: { request: Request }) {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const providers = useAtomValue(primaryServerProvidersAtom).filter(
    (p) => p.enabled && p.models.length,
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [options, setOptions] = useState<LaunchOptions>();
  const [provider, setProvider] = useState("");
  const [folder, setFolder] = useState("");
  const [project, setProject] = useState("");
  const [thread, setThread] = useState(false);
  const [preview, setPreview] = useState<ActionPreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const choices = options?.providers[provider];
  const title =
    request.kind === "start"
      ? gt`New agent`
      : request.kind === "fork"
        ? gt`Fork agent`
        : gt`Stop job`;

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
        if (!controller.signal.aborted) setError(String(e));
      });
    return () => controller.abort();
  }, [request]);

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setPreview(undefined);
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }

  async function submit(data: FormData) {
    if (preview) {
      await runAction(villageClient, preview);
      close();
      return;
    }
    const value = (key: string) => String(data.get(key) ?? "");
    const name = value("name");
    if (request.kind !== "start") {
      setPreview(
        await previewAction(villageClient, { kind: request.kind, id: request.agent.id, name }),
      );
      return;
    }
    const prompt = value("prompt");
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

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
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
                                  const reason = failureReason(e);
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
                      rows={5}
                      maxLength={thread ? undefined : choices?.promptMax}
                    />
                  </label>
                </>
              )}
              {request.kind !== "stop" && (
                <label data-slot="field">
                  <T>Name (optional)</T>
                  <Input name="name" maxLength={thread ? 80 : (choices?.nameMax ?? 80)} />
                </label>
              )}
            </fieldset>
            {preview && (
              <>
                <p className="break-all">{preview.cwd}</p>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3">
                  {preview.command}
                </pre>
                {preview.blocked && <p role="alert">{preview.blocked}</p>}
              </>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={close}>
                <T>Cancel</T>
              </Button>
              {preview && (
                <Button variant="outline" disabled={busy} onClick={() => setPreview(undefined)}>
                  <T>Back</T>
                </Button>
              )}
              <Deliberate act={thread ? "thread" : preview?.confirm}>
                <Button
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
            </div>
          </form>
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
