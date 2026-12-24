import { useGT } from "gt-react";
import { useRef } from "react";
import { toastManager } from "../../components/ui/toast";
import { useStableCallback } from "../../hooks/useStableCallback";

export interface Outcome {
  /** The message's. */
  readonly id: string;
  readonly kind: "sent" | "rejected" | "kept";
  readonly title: string;
  readonly about: string;
}

/** Nobody decided, so perhaps nobody is there: it waits until somebody looks at the window. */
export const outcomeToast = (type: "info" | "error", title: string, description: string) => ({
  type,
  title,
  description,
  timeout: 0,
  data: { dismissAfterVisibleMs: 10_000 },
});

/** With more of them than this, nobody reads each one, as after a night. */
const SINGLE = 3;

/** Says what became of messages nobody decided on: a few one by one, more of them in one toast. */
export function useDigest() {
  const gt = useGT();
  const singles = useRef(new Map<string, Outcome>());
  const summary = useRef<{ readonly id: string; readonly outcomes: Outcome[] } | null>(null);

  return useStableCallback((outcome: Outcome) => {
    const single = singles.current;
    const last = summary.current;
    if (!last && single.size < SINGLE) {
      const id: string = toastManager.add({
        ...outcomeToast("info", outcome.title, outcome.about),
        onClose: () => single.delete(id),
      });
      single.set(id, outcome);
      return;
    }
    const outcomes = [outcome, ...(last?.outcomes ?? [...single.values()].toReversed())];
    const number = (kind: Outcome["kind"]) => outcomes.filter((one) => one.kind === kind).length;
    const [sent, rejected, kept] = [number("sent"), number("rejected"), number("kept")];
    const toast = {
      type: "info",
      title: gt`Messages decided without you: ${{ count: outcomes.length }}`,
      description: [
        sent && gt`Sent: ${{ count: sent }}`,
        rejected && gt`Rejected: ${{ count: rejected }}`,
        kept && gt`Kept in the mailbox: ${{ count: kept }}`,
      ]
        .filter(Boolean)
        .join(" · "),
      // The only place that lists them, so it stays until it is closed.
      timeout: 0,
      data: {
        expandableContent: (
          <ul data-outcomes="" className="grid gap-1.5 text-xs">
            {outcomes.map(({ id, title, about }) => (
              <li key={id} className="wrap-break-word">
                <span className="block font-medium">{title}</span>
                <span className="block text-muted-foreground">{about}</span>
              </li>
            ))}
          </ul>
        ),
      },
    };
    if (last) {
      toastManager.update(last.id, toast);
      summary.current = { id: last.id, outcomes };
      return;
    }
    for (const id of single.keys()) toastManager.close(id);
    summary.current = {
      id: toastManager.add({ ...toast, onClose: () => void (summary.current = null) }),
      outcomes,
    };
  });
}
