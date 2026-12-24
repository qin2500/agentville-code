import { useGT } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { villageStore } from "../village/store";
import { api } from "./api";
import { Messages } from "./Messages";
import { Prep, type Action } from "./Prep";
import { Restore } from "./Restore";
import "./fleet.css";

type View = "menu" | "one" | "many" | "restore" | Action;

export default function Fleet() {
  const gt = useGT();
  const { snapshot, updatedAt } = useSyncExternalStore(
    villageStore.subscribe,
    villageStore.getState,
  );
  const [view, open] = useState<View>();
  const [online, setOnline] = useState(0);
  const [dismissed, dismiss] = useState(() => localStorage.getItem("agentville.fleet.nudge"));
  const [error, setError] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Listen for reconnects while the Fleet control is mounted.
  useEffect(() => {
    const onOnline = () => setOnline(Date.now());
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);
  const fleet = snapshot?.fleet;
  if (!fleet || !snapshot) return null;
  const { pending, restore, last } = fleet;
  const lost = (restore?.lost ?? 0) + (restore?.sessions ?? 0);
  const resume =
    pending &&
    dismissed !== String(pending.at) &&
    (pending.kind === "reboot"
      ? pending.rebootDetected
      : online > pending.at || (updatedAt ?? 0) - pending.at > 120000);
  const titles = {
    menu: gt`Fleet actions`,
    offline: gt`Prep for internet loss`,
    reboot: gt`Prep for laptop reboot`,
    resume: gt`Resume`,
    continue: gt`Continue stuck agents`,
    restore: gt`Restore after crash`,
    commands: gt`Commands to run after reboot`,
    one: gt`Message one agent`,
    many: gt`Message agents`,
  };
  return (
    <>
      <button
        className="shrink-0 rounded-md border px-3 py-1 hover:bg-muted"
        data-agentville-open="fleet"
        onClick={() => open("menu")}
      >
        {gt`Fleet`} {pending && gt`· Paused`} ▾
      </button>
      <button
        className="shrink-0 rounded-md border px-3 py-1 hover:bg-muted"
        data-agentville-open="message-agents"
        onClick={() => open("many")}
      >
        {gt`Message agents…`}
      </button>
      {resume ? (
        <div className="flex items-center gap-2">
          {gt`Agents paused`} ({pending.ids.length}){" "}
          <button onClick={() => open("resume")}>{titles.resume}</button>
          <button
            onClick={() => {
              dismiss(String(pending.at));
              localStorage.setItem("agentville.fleet.nudge", String(pending.at));
            }}
          >{gt`Not now`}</button>
        </div>
      ) : (
        lost > 0 &&
        !restore?.dismissed && (
          <div className="flex items-center gap-2">
            {lost === 1
              ? gt`Your Mac restarted: 1 agent was running.`
              : gt`Your Mac restarted: ${{ count: lost }} agents were running.`}{" "}
            <button onClick={() => open("restore")}>{gt`Restore`}</button>
            <button
              onClick={() => {
                void api("restore/dismiss", {}).catch((e) => setError(String(e)));
              }}
            >{gt`Dismiss`}</button>
            {error && <span role="alert">{error}</span>}
          </div>
        )
      )}
      <Dialog
        open={!!view}
        onOpenChange={(value) => {
          if (!value) open(undefined);
        }}
      >
        <DialogPopup className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          {view && (
            <div
              key={view}
              data-fleet=""
              className="p-6"
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
                  event.preventDefault();
              }}
            >
              {view === "one" || view === "many" ? (
                <Messages single={view === "one"} snapshot={snapshot} />
              ) : (
                <>
                  <DialogTitle>{titles[view]}</DialogTitle>
                  {view === "menu" ? (
                    <div className="grid gap-2">
                      <button onClick={() => open("many")}>{titles.many}</button>
                      <button onClick={() => open("one")}>{titles.one}</button>
                      <button onClick={() => open("offline")}>
                        {titles.offline}
                        <small>{gt`Commit work locally, write a resume note and pause network work.`}</small>
                      </button>
                      <button onClick={() => open("reboot")}>
                        {titles.reboot}
                        <small>{gt`Also stop background processes and record how to restart them.`}</small>
                      </button>
                      <button onClick={() => open("resume")}>
                        {titles.resume} {pending && `(${pending.ids.length})`}
                      </button>
                      {pending?.kind === "reboot" && (
                        <button onClick={() => open("commands")}>{titles.commands}</button>
                      )}
                      <button
                        disabled={!(snapshot.counts.continuable ?? snapshot.counts.errors)}
                        onClick={() => open("continue")}
                      >
                        {titles.continue} ({snapshot.counts.continuable ?? snapshot.counts.errors})
                      </button>
                      <button disabled={!lost} onClick={() => open("restore")}>
                        {titles.restore} ({lost})
                      </button>
                      {last && (
                        <small>
                          {gt`Last sent`} · {last.kind} · {last.ids.length} ·{" "}
                          {new Date(last.at).toLocaleString()}
                        </small>
                      )}
                    </div>
                  ) : view === "restore" ? (
                    <Restore />
                  ) : (
                    <Prep kind={view} fleet={fleet} />
                  )}
                </>
              )}
            </div>
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}
