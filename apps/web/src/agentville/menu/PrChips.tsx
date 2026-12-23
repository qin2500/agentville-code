import type { Agent } from "@t3tools/agentville-client";
import { part, plural, useGT } from "gt-react";

type Pr = Agent["prs"][number];

/** The agent's pull requests, each with its state, checks and review, as legacy `prs.prTone`. */
export function PrChips({ prs, onOpen }: { prs: Agent["prs"]; onOpen: () => void }) {
  const gt = useGT();
  const state = (name: Pr["state"]) =>
    name === "open"
      ? gt({ context: "pull request state" })`Open`
      : name === "draft"
        ? gt({ context: "pull request state" })`Draft`
        : name === "merged"
          ? gt({ context: "pull request state" })`Merged`
          : name === "closed"
            ? gt({ context: "pull request state" })`Closed`
            : "";
  function words(pr: Pr) {
    if (!state(pr.state)) return "";
    const live = pr.state === "open" || pr.state === "draft";
    const count = pr.checks?.failed ?? 0;
    return [
      state(pr.state),
      live && count > 0
        ? gt`${plural({ count }, { one: part`${{ count }} check failing`, other: part`${{ count }} checks failing` })}`
        : live && pr.checks?.pending
          ? gt`checks running`
          : "",
      pr.review === "approved"
        ? gt`Approved`
        : pr.review === "changes"
          ? gt`Changes requested`
          : pr.review === "required"
            ? gt`Review required`
            : "",
    ]
      .filter(Boolean)
      .join(", ");
  }
  if (!prs.length) return null;
  return (
    <p className="flex flex-wrap gap-1 pt-1" aria-label={gt`Pull requests`}>
      {prs.map((pr) => {
        const described = words(pr);
        const suffix = described ? ` (${described})` : "";
        const failing =
          (pr.state === "open" || pr.state === "draft") && (pr.checks?.failed ?? 0) > 0;
        const props = {
          className: "rounded bg-muted px-1.5 font-mono text-xs",
          "data-av-pr": pr.state ?? "",
          "data-failing": failing,
        };
        const label = (
          <>
            #{pr.id}
            {described && <span className="sr-only">{suffix}</span>}
          </>
        );
        // Anything but a web address is shown, never linked.
        return /^https?:\/\//i.test(pr.href) ? (
          <a
            key={pr.href}
            {...props}
            href={pr.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onOpen}
            // oxlint-disable-next-line t3code/no-native-title-tooltip -- the menu is a modal dialog in the top layer, above any portalled tooltip.
            title={gt`Open PR #${{ id: pr.id }}${{ suffix }} in a new tab`}
          >
            {label}
          </a>
        ) : (
          <span
            key={pr.id}
            {...props}
            // oxlint-disable-next-line t3code/no-native-title-tooltip -- the menu is a modal dialog in the top layer, above any portalled tooltip.
            title={gt`PR #${{ id: pr.id }}${{ suffix }}`}
          >
            {label}
          </span>
        );
      })}
    </p>
  );
}
