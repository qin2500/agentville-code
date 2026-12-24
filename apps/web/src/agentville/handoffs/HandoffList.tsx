import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Deliberate } from "../deliberate";
import { actions, waitsForAnswer, type Handoffs } from "./model";

export function HandoffList({
  records,
  run,
  refusal,
}: {
  records: typeof Handoffs.Type.handoffs;
  /** `at`: the handoff whose button was pressed, for `refusal` to say there what went wrong. */
  run: (path: string, body: object, at: string) => void;
  refusal?: (at: string) => ReactNode;
}) {
  const gt = useGT();
  const labels: Record<string, string> = {
    approve: gt`Approve`,
    retry: gt`Retry`,
    undo: gt`Undo`,
    dismiss: gt`Dismiss`,
  };
  const states: Record<string, string> = {
    planned: gt`Planned`,
    waiting_idle: gt`Waiting for a turn boundary`,
    noted: gt`Note written`,
    starting: gt`Starting`,
    started: gt`Running`,
    stopping: gt`Stopping old agent`,
    done: gt`Done`,
    failed: gt`Failed`,
    cancelled: gt`Cancelled`,
    undone: gt`Undone`,
  };
  const rows = records.filter((h) => !h.dismissed);
  const asks = rows.some(waitsForAnswer);
  const [asked, setAsked] = useState(asks);
  const [open, setOpen] = useState(asks);
  // It opens by itself when the first question comes, and stays as the person leaves it.
  if (asks !== asked) {
    setAsked(asks);
    if (asks) setOpen(true);
  }
  if (!rows.length) return null;
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">
        <T>Handoffs</T> · {rows.length}
      </summary>
      <ul>
        {rows.map((h) => (
          <li key={h.id} className="space-y-1 border-t py-3 break-words">
            <strong>
              {h.from.name || h.from.agentId} ({h.from.provider}) → {h.to.name || h.to.provider}
            </strong>
            <p>{waitsForAnswer(h) ? gt`Waits for your answer` : (states[h.state] ?? h.state)}</p>
            {h.noteUrl && /^https?:\/\//i.test(h.noteUrl) ? (
              <a className="underline" href={h.noteUrl} target="_blank" rel="noopener noreferrer">
                <T>Note</T>
              </a>
            ) : (
              h.notePath && (
                <p>
                  <T>Note</T>: <code className="break-all">{h.notePath}</code>
                </p>
              )
            )}
            {h.state === "failed" && (
              <p>
                <T>The new agent didn't start. Retry, or dismiss it and go on with the old one.</T>
              </p>
            )}
            <p>{[h.note, h.warning, h.error].filter(Boolean).join(" · ")}</p>
            <div className="flex gap-2">
              {actions(h.state).map((action) => (
                <Deliberate key={action} act={action}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => run("handoffs/" + h.id + "/" + action, {}, h.id)}
                  >
                    {labels[action]}
                  </Button>
                </Deliberate>
              ))}
            </div>
            {refusal?.(h.id)}
          </li>
        ))}
      </ul>
    </details>
  );
}
