import type {
  AccountStatusResponse,
  AccountSwitchResponse,
  AccountUndoResponse,
  SwitchPlanSession,
} from "@t3tools/agentville-client";
import { msg, Plural, T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, CircleAlertIcon, MinusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button, InlineButton } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { Deliberate } from "../deliberate";
import { LOGIN_CMD, RELOGIN_CMD, unconfirmedLogin } from "./logic";

export type SwitchDialogView = "loading" | "error" | "confirm" | "busy" | "results";

export interface SwitchDialogState {
  readonly open: boolean;
  readonly target: string | null;
  readonly view: SwitchDialogView;
  readonly status: AccountStatusResponse | null;
  readonly loadError: string;
  readonly switchError: string;
  readonly result: AccountSwitchResponse | null;
  readonly undone: AccountUndoResponse | null;
  readonly undoError: string;
  readonly undoBusy: boolean;
}

export interface AccountSwitchDialogProps {
  readonly state: SwitchDialogState;
  readonly currentName: string;
  readonly targetShortName: string;
  readonly targetLongName: string;
  readonly restoredName: string;
  readonly resultLongName: string;
  readonly termName?: string | undefined;
  readonly isSessionLive?: ((id: string) => boolean) | undefined;
  readonly onClose: () => void;
  readonly onReload: () => void;
  readonly onSwitch: () => void;
  readonly onUndo: () => void;
  readonly onOpenSession: (id: string) => Promise<string | null>;
  /** Signs in again to the account of the result; absent when that is not a saved one. */
  readonly onSignIn?: (() => void) | undefined;
}

const JOB_STATUS_LABELS: Readonly<Record<string, string>> = {
  respawned: msg("Restarted"),
  failed: msg("Failed"),
  unchanged: msg("No restart needed"),
  waiting: msg("Will restart when idle"),
  pending: msg("Restarts later"),
};

function CopyButton({
  text,
  ariaLabel,
  inline = false,
}: {
  readonly text: string;
  readonly ariaLabel?: string;
  readonly inline?: boolean;
}) {
  const gt = useGT();
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  const handleCopy = async () => {
    let copied = true;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      copied = await navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
    } else {
      copied = false;
    }
    setStatus(copied ? "copied" : "failed");
    window.setTimeout(() => setStatus("idle"), 1500);
  };

  const label =
    status === "copied" ? gt`Copied` : status === "failed" ? gt`Couldn't copy` : gt`Copy`;

  if (inline) {
    return (
      <InlineButton aria-label={ariaLabel} onClick={() => void handleCopy()}>
        {label}
      </InlineButton>
    );
  }
  return (
    <Button aria-label={ariaLabel} onClick={() => void handleCopy()} size="xs" variant="ghost">
      {label}
    </Button>
  );
}

function SessionsSection({
  sessions,
  termName,
  isSessionLive,
  onOpenSession,
}: {
  readonly sessions: ReadonlyArray<SwitchPlanSession>;
  readonly termName?: string | undefined;
  readonly isSessionLive?: ((id: string) => boolean) | undefined;
  readonly onOpenSession: (id: string) => Promise<string | null>;
}) {
  const gt = useGT();
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [openingId, setOpeningId] = useState<string | null>(null);

  if (sessions.length === 0) return null;

  const handleOpen = async (session: SwitchPlanSession) => {
    if (isSessionLive?.(session.id)) {
      setErrors((prev) => ({
        ...prev,
        [session.id]: gt`Still running. Quit it in its terminal first, then open it here.`,
      }));
      return;
    }
    setOpeningId(session.id);
    setErrors((prev) => ({ ...prev, [session.id]: "" }));
    const err = await onOpenSession(session.id);
    setOpeningId(null);
    if (err) {
      setErrors((prev) => ({ ...prev, [session.id]: err }));
    }
  };

  return (
    <section className="space-y-2" data-switch-sessions="">
      <h3 className="text-sm font-semibold">
        <T>
          <Plural
            n={sessions.length}
            one={
              <>
                <Var>{sessions.length}</Var> terminal session
              </>
            }
          >
            <Var>{sessions.length}</Var> terminal sessions
          </Plural>{" "}
          to resume yourself
        </T>
      </h3>
      <p className="text-xs text-muted-foreground">
        <T>Agentville never touches these. Quit each one in its terminal, then reopen it.</T>
      </p>
      <ul className="divide-y divide-border rounded-md border">
        {sessions.map((session) => {
          const cmd = session.resume || session.cwd || "";
          const err = errors[session.id];
          return (
            <li
              key={session.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-3 py-2 text-xs"
              data-session={session.id}
            >
              <div className="min-w-0">
                <b className="truncate font-semibold" dir="auto">
                  {session.name}
                </b>
                {session.note ? (
                  <span className="text-muted-foreground"> · {session.note}</span>
                ) : null}
                <div className="mt-0.5 flex min-w-0 items-baseline gap-2">
                  <SharedTooltipTrigger
                    label={cmd}
                    render={
                      <code
                        className="min-w-0 truncate font-mono text-2xs text-muted-foreground"
                        dir="ltr"
                      />
                    }
                  >
                    {cmd}
                  </SharedTooltipTrigger>
                  {session.resume ? (
                    <CopyButton
                      ariaLabel={gt`Copy the resume command for ${{ name: session.name }}`}
                      inline
                      text={session.resume}
                    />
                  ) : null}
                </div>
              </div>
              <Button
                disabled={openingId === session.id}
                onClick={() => void handleOpen(session)}
                size="xs"
                variant="ghost"
              >
                <T>
                  Open in <Var>{termName || gt`a terminal`}</Var>
                </T>
              </Button>
              {err ? (
                <p className="col-span-full text-xs text-destructive-foreground" role="alert">
                  {err}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What became of each background job; what needs the person comes first. */
function JobResults({
  jobs,
  results,
}: {
  readonly jobs: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly results: AccountSwitchResponse["results"];
}) {
  const gt = useGT();
  const m = useMessages();
  const sorted = results.toSorted(
    (a, b) => Number(b.status === "failed") - Number(a.status === "failed"),
  );
  return (
    <section className="space-y-2" data-acct-results="">
      <h3 className="text-sm font-semibold">
        <T>
          Background jobs · <Var>{results.length}</Var>
        </T>
      </h3>
      {results.length > 0 ? (
        <ul className="divide-y divide-border rounded-md border">
          {sorted.map((entry) => {
            const jobName = jobs.find((j) => j.id === entry.id)?.name || entry.id;
            const respawn = `claude respawn ${entry.id}`;
            const details = [
              m(JOB_STATUS_LABELS[entry.status] ?? msg("Skipped")),
              entry.detail,
              entry.verified ? gt`verified: ${{ verified: entry.verified }}` : "",
              entry.restarted ? gt`then ${{ restarted: entry.restarted }}` : "",
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li
                key={entry.id}
                className="grid gap-0.5 px-3 py-2 text-xs"
                data-status={entry.status}
              >
                <b className="flex items-center gap-1.5 font-semibold">
                  {entry.status === "respawned" ? (
                    <CheckIcon aria-hidden="true" className="size-3.5 text-success-foreground" />
                  ) : entry.status === "failed" ? (
                    <CircleAlertIcon
                      aria-hidden="true"
                      className="size-3.5 text-destructive-foreground"
                    />
                  ) : (
                    <MinusIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  )}
                  <span className="truncate" dir="auto">
                    {jobName}
                  </span>
                </b>
                <code
                  className={cn(
                    "font-mono text-2xs break-words",
                    entry.status === "failed"
                      ? "text-destructive-foreground"
                      : "text-muted-foreground",
                  )}
                  dir="ltr"
                >
                  {details}
                </code>
                {entry.status === "failed" ? (
                  <span className="flex items-baseline gap-2">
                    <code className="font-mono text-2xs" dir="ltr">
                      {respawn}
                    </code>
                    <CopyButton
                      ariaLabel={gt`Copy the restart command for ${{ name: jobName }}`}
                      inline
                      text={respawn}
                    />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          <T>No background jobs were running.</T>
        </p>
      )}
    </section>
  );
}

export function AccountSwitchDialog({
  state,
  currentName,
  targetShortName,
  targetLongName,
  restoredName,
  resultLongName,
  termName,
  isSessionLive,
  onClose,
  onReload,
  onSwitch,
  onUndo,
  onOpenSession,
  onSignIn,
}: AccountSwitchDialogProps) {
  const gt = useGT();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusKey = `${state.view}:${Boolean(state.undone)}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the dialog heading when opening or changing phase for screen-reader announcements
  useEffect(() => {
    if (state.open && focusKey) {
      titleRef.current?.focus();
    }
  }, [state.open, focusKey]);

  const status = state.status;
  const jobs = status?.plan?.jobs ?? [];
  const sessions = status?.plan?.sessions ?? [];
  const managed = status?.plan?.managed ?? [];
  const target = state.target;

  const notReady =
    target === "personal" && status?.profile === "pool" && status.personalReady === false;
  const personalFromPool = target === "personal" && status?.profile === "pool";
  const swapsLogin = target !== null && target !== "pool" && target !== "personal";
  // From one account to another a job keeps running; only to or from the pool it must restart.
  const keepsRunning = swapsLogin && status?.profile === "personal";
  const noStash = target === "pool" && Boolean(status && !status.poolStashed);

  const renderContent = () => {
    if (state.view === "loading" || state.view === "error") {
      return (
        <>
          <DialogHeader>
            <DialogTitle ref={titleRef} tabIndex={-1}>
              <T>Switch account</T>
            </DialogTitle>
            <DialogDescription>
              {state.view === "loading" ? (
                <T>Checking what a switch would do…</T>
              ) : (
                <T>
                  Couldn't check: <Var>{state.loadError}</Var>
                </T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={onClose} variant="ghost">
              <T>Cancel</T>
            </Button>
            {state.view === "error" ? (
              <Button onClick={onReload}>
                <T>Try again</T>
              </Button>
            ) : null}
          </DialogFooter>
        </>
      );
    }

    if (state.view === "confirm" || state.view === "busy") {
      const busy = state.view === "busy";
      if (status?.blocked) {
        return (
          <>
            <DialogHeader>
              <DialogTitle ref={titleRef} tabIndex={-1}>
                <T>Switch account</T>
              </DialogTitle>
              <DialogDescription>{status.blocked}.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={onClose}>
                <T>Close</T>
              </Button>
            </DialogFooter>
          </>
        );
      }

      return (
        <>
          <DialogHeader>
            <DialogTitle ref={titleRef} tabIndex={-1}>
              <T>
                Switch to <Var>{targetLongName}</Var>
              </T>
            </DialogTitle>
            <DialogDescription>
              <T>
                You're on <Var>{currentName}</Var>. Here is exactly what will happen.
              </T>
            </DialogDescription>
            {notReady || (personalFromPool && status?.personalReady === "unknown") ? (
              <div
                className={cn(
                  "grid gap-2 rounded-md border p-3 text-xs",
                  notReady ? "border-warning/40 bg-warning-surface" : "border-border bg-muted/40",
                )}
                data-acct-login=""
              >
                <p>
                  {notReady ? (
                    <T>
                      One-time setup: run{" "}
                      <code className="font-mono text-foreground" dir="ltr">
                        <Var>{LOGIN_CMD}</Var>
                      </code>{" "}
                      with your personal account, then come back.
                    </T>
                  ) : (
                    <T>
                      We couldn't confirm a personal login; the first job is a test and everything
                      rolls back if it fails. If you haven't logged in yet, run{" "}
                      <code className="font-mono text-foreground" dir="ltr">
                        <Var>{LOGIN_CMD}</Var>
                      </code>{" "}
                      with your personal account, then come back.
                    </T>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={LOGIN_CMD} />
                  {notReady ? (
                    <Button onClick={onReload} size="xs" variant="ghost">
                      <T>I've logged in, check again</T>
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : personalFromPool && status?.personalReady === true ? (
              <div
                className="grid gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs"
                data-acct-login=""
              >
                <p>
                  <T>
                    ✓ Personal login found. To use a different personal account first, run{" "}
                    <code className="font-mono text-foreground" dir="ltr">
                      <Var>{RELOGIN_CMD}</Var>
                    </code>
                    , or add it from the Account menu.
                  </T>
                </p>
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={RELOGIN_CMD} />
                  <Button onClick={onReload} size="xs" variant="ghost">
                    <T>Check again</T>
                  </Button>
                </div>
              </div>
            ) : null}

            {swapsLogin ? (
              <p className="text-xs text-muted-foreground">
                <T>
                  Claude Code's login becomes <Var>{targetShortName}</Var>. The login it has now is
                  saved first, so you can switch back.
                </T>
              </p>
            ) : null}

            {noStash ? (
              <p className="text-xs text-warning-foreground">
                <T>There is no saved pool profile to restore.</T>
              </p>
            ) : null}

            {busy ? (
              <p className="text-xs text-warning-foreground" role="status">
                <T>
                  Switching now. This can take a few minutes; you can hide this and Agentville tells
                  you when it's done.
                </T>
              </p>
            ) : null}
          </DialogHeader>

          <DialogPanel>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">
                {keepsRunning ? (
                  <T>
                    Background jobs · <Var>{jobs.length}</Var>
                  </T>
                ) : (
                  <T>
                    <Plural
                      n={jobs.length}
                      one={
                        <>
                          <Var>{jobs.length}</Var> background job
                        </>
                      }
                    >
                      <Var>{jobs.length}</Var> background jobs
                    </Plural>{" "}
                    restart with full context on <Var>{targetLongName}</Var>
                  </T>
                )}
              </h3>
              {jobs.length > 0 ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    {keepsRunning ? (
                      <T>
                        They go on and use the new login from their next request. Only those whose
                        settings change restart, with their full context.
                      </T>
                    ) : (
                      <T>
                        One at a time, with{" "}
                        <code className="font-mono text-foreground" dir="ltr">
                          claude respawn
                        </code>
                        ; each keeps its conversation. If the first one doesn't come back healthy,
                        everything is put back and the rest are left alone.
                      </T>
                    )}
                  </p>
                  <ul className="divide-y divide-border rounded-md border">
                    {jobs.map((job) => (
                      <li
                        key={job.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                      >
                        <b className="truncate font-semibold" dir="auto">
                          {job.name}
                        </b>
                        <code
                          className="shrink-0 font-mono text-2xs text-muted-foreground"
                          dir="ltr"
                        >
                          {job.id}
                          {!job.live ? (
                            <>
                              {" · "}
                              <T>not running</T>
                            </>
                          ) : null}
                        </code>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {swapsLogin ? (
                    <T>No background jobs are running. Only the saved login changes.</T>
                  ) : (
                    <T>No background jobs are running. Only the saved settings change.</T>
                  )}
                </p>
              )}
            </section>

            {managed.length > 0 ? (
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold">
                  <T>
                    Threads · <Var>{managed.length}</Var>
                  </T>
                </h3>
                <ul className="divide-y divide-border rounded-md border">
                  {managed.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                    >
                      <b className="truncate font-semibold" dir="auto">
                        {item.name}
                      </b>
                      <span className="text-muted-foreground">{item.detail}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <SessionsSection
              isSessionLive={isSessionLive}
              onOpenSession={onOpenSession}
              sessions={sessions}
              termName={termName}
            />
          </DialogPanel>

          <DialogFooter>
            {state.switchError ? (
              <p
                className="mr-auto text-xs text-destructive-foreground"
                data-acct-err=""
                role="alert"
              >
                {state.switchError}
              </p>
            ) : null}
            <Button onClick={onClose} variant="ghost">
              {busy ? <T>Hide</T> : <T>Cancel</T>}
            </Button>
            <Deliberate act="switch">
              <Button aria-busy={busy || undefined} disabled={busy} onClick={onSwitch}>
                {busy ? (
                  keepsRunning ? (
                    <T>Switching…</T>
                  ) : (
                    <T>
                      Switching… restarting{" "}
                      <Plural
                        n={jobs.length}
                        one={
                          <>
                            <Var>{jobs.length}</Var> job
                          </>
                        }
                      >
                        <Var>{jobs.length}</Var> jobs
                      </Plural>
                    </T>
                  )
                ) : (
                  <T>
                    Switch to <Var>{targetShortName}</Var>
                  </T>
                )}
              </Button>
            </Deliberate>
          </DialogFooter>
        </>
      );
    }

    const result = state.result;
    if (!result) return null;
    const count = (...statuses: ReadonlyArray<string>) =>
      result.results.filter((entry) => statuses.includes(entry.status)).length;
    const respawnedCount = count("respawned");
    const unchangedCount = count("unchanged");
    const waitingCount = count("waiting", "pending");
    const failedCount = count("failed");
    // A reason comes only with a switch that was put back, or that could not even be put back.
    const failed = Boolean(result.restored || result.reason);
    const unconfirmed = unconfirmedLogin(result.reason);
    const signIn = unconfirmed?.signIn && !state.undone ? onSignIn : undefined;

    return (
      <>
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {state.undone ? (
              <T>
                Settings restored: <Var>{restoredName}</Var>
              </T>
            ) : result.restored ? (
              <T>Nothing changed: the switch was rolled back</T>
            ) : failed ? (
              <T>The switch failed and could not be put back</T>
            ) : (
              <T>
                Now on <Var>{resultLongName}</Var>
              </T>
            )}
          </DialogTitle>
          <DialogDescription>
            {state.undone && unchangedCount > 0 ? (
              <T>
                The saved settings and login are back as they were before the switch. Running jobs
                use that login again from their next request.
              </T>
            ) : state.undone ? (
              <T>
                The saved settings and login are back as they were before the switch. Running jobs
                keep their current account until they restart. Switch again to move them now.
              </T>
            ) : unconfirmed?.signIn ? (
              <T>
                The login of <Var>{resultLongName}</Var> couldn't be confirmed:{" "}
                <Var>{unconfirmed.cause}</Var>. Sign in to it again, then switch once more.
              </T>
            ) : unconfirmed ? (
              <T>
                The login of <Var>{resultLongName}</Var> couldn't be confirmed:{" "}
                <Var>{unconfirmed.cause}</Var>. Try again in a few minutes.
              </T>
            ) : failed && !result.restored ? (
              result.reason
            ) : result.restored ? (
              <T>
                Switched back: <Var>{result.reason || gt`the switch could not be completed`}</Var>
              </T>
            ) : (
              <>
                {respawnedCount > 0 ? (
                  <T>
                    <Plural
                      n={respawnedCount}
                      one={
                        <>
                          <Var>{respawnedCount}</Var> job
                        </>
                      }
                    >
                      <Var>{respawnedCount}</Var> jobs
                    </Plural>{" "}
                    restarted on <Var>{resultLongName}</Var>.
                  </T>
                ) : null}{" "}
                {unchangedCount > 0 ? (
                  <T>
                    <Plural
                      n={unchangedCount}
                      one={
                        <>
                          <Var>{unchangedCount}</Var> job goes on without a restart and uses the new
                          login from its next request.
                        </>
                      }
                    >
                      <Var>{unchangedCount}</Var> jobs go on without a restart and use the new login
                      from their next request.
                    </Plural>
                  </T>
                ) : null}{" "}
                {waitingCount > 0 ? (
                  <T>
                    <Plural
                      n={waitingCount}
                      one={
                        <>
                          <Var>{waitingCount}</Var> job restarts later; the list says when.
                        </>
                      }
                    >
                      <Var>{waitingCount}</Var> jobs restart later; the list says when.
                    </Plural>
                  </T>
                ) : null}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          {result.verified === false && !failed ? (
            <p className="text-xs text-muted-foreground">
              <T>
                Couldn't verify the new login: <Var>{result.note || gt`unknown reason`}</Var>
              </T>
            </p>
          ) : null}

          {failedCount > 0 && !failed && !state.undone ? (
            <p className="text-xs text-destructive-foreground" role="alert">
              <T>
                <Plural
                  n={failedCount}
                  one={
                    <>
                      <Var>{failedCount}</Var> job did not restart and may still use the previous
                      account. Run its command below in a terminal.
                    </>
                  }
                >
                  <Var>{failedCount}</Var> jobs did not restart and may still use the previous
                  account. Run their commands below in a terminal.
                </Plural>
              </T>
            </p>
          ) : null}

          {/* Before a switch that failed touched any, the engine names none, whatever is running. */}
          {failed && result.results.length === 0 ? null : (
            <JobResults jobs={jobs} results={result.results} />
          )}

          {!state.undone ? (
            <SessionsSection
              isSessionLive={isSessionLive}
              onOpenSession={onOpenSession}
              sessions={result.sessions ?? []}
              termName={termName}
            />
          ) : null}
        </DialogPanel>

        <DialogFooter>
          {state.undoError ? (
            <p className="mr-auto text-xs text-destructive-foreground" role="alert">
              {state.undoError}
            </p>
          ) : null}
          {!result.restored && !state.undone ? (
            <Deliberate act="undo">
              <Button
                aria-busy={state.undoBusy || undefined}
                disabled={state.undoBusy}
                onClick={onUndo}
                variant="ghost"
              >
                {state.undoBusy ? <T>Undoing…</T> : <T>Undo</T>}
              </Button>
            </Deliberate>
          ) : null}
          {signIn ? (
            <Button onClick={onClose} variant="ghost">
              <T>Close</T>
            </Button>
          ) : (
            <Button onClick={onClose}>
              <T>Done</T>
            </Button>
          )}
          {signIn ? (
            <Deliberate act="sign-in">
              <Button onClick={signIn}>
                <T>
                  Sign in to <Var>{resultLongName}</Var> again
                </T>
              </Button>
            </Deliberate>
          ) : null}
        </DialogFooter>
      </>
    );
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={state.open}
    >
      <DialogPopup data-acct-dialog="" showCloseButton={false}>
        {renderContent()}
      </DialogPopup>
    </Dialog>
  );
}
