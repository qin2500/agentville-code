import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { cn } from "../../lib/utils";
import type { TerminalStatus } from "./session";
import { useStatusText } from "./useTerminalState";

function dot(status: TerminalStatus) {
  switch (status.kind) {
    case "attached":
      return "bg-success";
    case "exited":
    case "ended":
      return "bg-muted-foreground";
    case "failed":
      return "bg-destructive";
    default:
      return "bg-warning";
  }
}

/** A terminal's state. In a tight bar only its dot stays, which says the rest to whoever asks. */
export function TerminalStatusText({ status }: { readonly status: TerminalStatus }) {
  const { text } = useStatusText()(status);
  return (
    <SharedTooltipTrigger
      label={text}
      render={<span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap" />}
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dot(status))} />
      <span className="group-data-tight-1/bar:sr-only">{text}</span>
    </SharedTooltipTrigger>
  );
}
