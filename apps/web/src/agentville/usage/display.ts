import { msg } from "gt-react";
import type { SpendReport, UsagePause } from "@t3tools/agentville-client";
import type { MessageResolver } from "../../i18n/messages";

export function tokens(n: number) {
  for (const [scale, suffix] of [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ] as const) {
    if (n >= scale) return (n / scale).toFixed(n >= scale * 10 ? 0 : 1) + suffix;
  }
  return String(Math.round(n));
}
export function time(at: number | null | undefined) {
  if (!at) return "";
  const date = new Date(at);
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    ...(date.toDateString() !== new Date().toDateString() ? { weekday: "short" } : {}),
  });
}
export function banner(d: typeof UsagePause.Type | undefined, m: MessageResolver) {
  if (d?.state === "resuming") return m(msg("Usage is back, resuming agents…"));
  if (!d?.enabled || d.state !== "paused") return "";
  const count = d.agents.length;
  return (
    "All accounts are out of usage. " +
    count +
    (count === 1 ? " agent" : " agents") +
    " paused. " +
    (d.until
      ? "Resumes automatically around " + time(d.until) + "."
      : "Resumes automatically when an account has room.")
  );
}
type Estimate = NonNullable<(typeof SpendReport.Type)["projection"]>["fiveHour"];
export function estimate(w: Estimate, m: MessageResolver) {
  if (!w) return m(msg("No reading"));
  if (w.state === "none") return m(msg("No 5-hour limit"));
  const reset = w.resetsAt ? " · resets " + time(w.resetsAt) : "";
  const used = Math.round(w.used) + "% used · ";
  switch (w.state) {
    case "out":
      return used + "Out of usage" + reset;
    case "runsOut":
      return used + (w.basis === "flatOut" ? "Earliest ≈ " : "Runs out ≈ ") + time(w.at) + reset;
    case "lasts":
      return (
        used + (w.resetsAt ? "Lasts until the reset at " + time(w.resetsAt) : "Not running out")
      );
    default:
      return used + "Gathering data…";
  }
}
