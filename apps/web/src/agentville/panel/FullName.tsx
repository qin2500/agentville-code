import type { ReactElement } from "react";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";

/**
 * Shows an agent's whole name over an element that may cut it off. Clicks go through the tooltip,
 * because in a list it lies on the row above.
 */
export function FullName({
  name,
  render,
}: {
  readonly name: string;
  readonly render: ReactElement;
}) {
  return <SharedTooltipTrigger label={name} className="pointer-events-none" render={render} />;
}
